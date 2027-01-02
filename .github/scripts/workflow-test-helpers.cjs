"use strict";

/* oxlint-disable typescript/no-require-imports -- CommonJS test helper intentionally uses require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { MAX_LISTED_FILES } = require("./pr-scope.cjs");
const { PUSH_BUILT_BRANCHES } = require("./trunk-push-scope.cjs");

const ROOT = path.join(__dirname, "..", "..");
const readRepo = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const listed = (...names) => names.map((filename) => ({ filename }));

/** The lines nested under a top-level workflow key. */
function section(workflow, key) {
  const lines = workflow.split("\n");
  const start = lines.indexOf(`${key}:`);
  assert.notEqual(start, -1, `${key} is missing`);
  const length = lines.slice(start + 1).findIndex((line) => /^\S/u.test(line));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join("\n");
}

/** Each step of the workflow's job, as text. */
const jobSteps = (workflow) =>
  section(workflow, "jobs")
    .split(/^ {4}steps:\n/mu)[1]
    .split(/^ {6}- /mu)
    .slice(1);

function fakeCore() {
  const written = { outputs: {}, summary: "" };
  const summary = {
    addRaw(text) {
      written.summary += text;
      return summary;
    },
    async write() {},
  };
  return {
    written,
    core: {
      setOutput: (name, value) => {
        written.outputs[name] = value;
      },
      info: () => {},
      summary,
    },
  };
}

function pullRequest(files, changedFiles = files.length) {
  const calls = [];
  const statuses = [];
  const listFiles = () => {};
  return {
    calls,
    statuses,
    context: {
      eventName: "pull_request",
      repo: { owner: "owner", repo: "repo" },
      serverUrl: "https://github.com",
      runId: 42,
      payload: {
        pull_request: {
          number: 7,
          changed_files: changedFiles,
          head: { sha: "abc123" },
        },
      },
    },
    github: {
      rest: {
        pulls: { listFiles },
        repos: {
          async createCommitStatus(body) {
            statuses.push(body);
          },
        },
      },
      async paginate(endpoint, options) {
        assert.equal(endpoint, listFiles);
        calls.push(options);
        return files;
      },
    },
  };
}

/** The pull request that ships a trunk, `behind` commits short of its base. */
function trunkPullRequest({
  behind = 0,
  files = listed("src/proxy.ts"),
  headRepo = "owner/repo",
  ref = PUSH_BUILT_BRANCHES[0],
} = {}) {
  const request = pullRequest(files);
  const compared = [];
  request.context.payload.pull_request.head = {
    ref,
    sha: "head-sha",
    repo: { full_name: headRepo },
  };
  request.context.payload.pull_request.base = { ref: "main", repo: { full_name: "owner/repo" } };
  request.github.rest.repos.compareCommitsWithBasehead = async ({ basehead }) => {
    compared.push(basehead);
    return { data: { behind_by: behind } };
  };
  return { ...request, compared };
}

/*
 * What the scopes have in common, one test each. `resolve` is the scope's decision and `flag` the
 * member of it that says whether the job runs.
 */

/** Any event but a readable pull request runs the job, and asks GitHub nothing. */
function testRunsByDefault({ resolve, flag }) {
  for (const eventName of ["push", "workflow_dispatch"]) {
    test(`a ${eventName} always runs, without listing files or comparing commits`, async () => {
      const { github, calls, compared } = trunkPullRequest();
      const scope = await resolve({ github, context: { eventName, payload: {} } });
      assert.equal(scope[flag], true);
      assert.deepEqual([calls, compared], [[], []]);
    });
  }

  test("a pull request event without its payload runs", async () => {
    const { github } = pullRequest([]);
    const context = { eventName: "pull_request", repo: {}, payload: {} };
    assert.equal((await resolve({ github, context }))[flag], true);
  });
}

/** A pull request is skipped only for a complete list of its files. */
function testFileList({ resolve, scopeForFiles, flag }) {
  const docs = (count) => listed(...Array.from({ length: count }, (_, i) => `docs/${i}.md`));
  for (const [what, files, count, runs] of [
    ["the longest complete", docs(MAX_LISTED_FILES - 1), MAX_LISTED_FILES - 1, false],
    ["a truncated", docs(MAX_LISTED_FILES), MAX_LISTED_FILES, true],
    ["an empty", [], 0, true],
    ["a missing", undefined, 1, true],
    ["an incomplete", docs(2), 3, true],
    ["an uncounted", docs(2), undefined, true],
    ["a malformed", [{}], 1, true],
  ]) {
    test(`${what} file list ${runs ? "runs" : "can be skipped"}`, () => {
      assert.equal(scopeForFiles(files, count)[flag], runs);
    });
  }

  test("a pull request lists its own files, with pagination", async () => {
    const { github, context, calls } = pullRequest(listed("README.md"));
    assert.equal((await resolve({ github, context }))[flag], false);
    assert.deepEqual(calls, [{ owner: "owner", repo: "repo", pull_number: 7, per_page: 100 }]);
  });

  test("a failed listing runs, and tells only its status", async () => {
    const { github, context } = pullRequest(listed("README.md"));
    github.paginate = async () => {
      throw Object.assign(new Error("request details"), { status: 502 });
    };
    const scope = await resolve({ github, context });
    assert.equal(scope[flag], true);
    assert.match(scope.reason, /HTTP 502/u);
    assert.doesNotMatch(scope.reason, /request details/u);
  });
}

/** The trunk's pull request is skipped only when its push run covers the same tree. */
function testTrunk({ resolve, flag }) {
  test("the trunk's pull request is left to the push run for the same tree", async () => {
    const { compared, ...request } = trunkPullRequest();
    const scope = await resolve(request);
    assert.equal(scope[flag], false);
    assert.match(scope.reason, /push run/u);
    assert.deepEqual(compared, ["main...head-sha"]);
  });

  for (const [what, options] of [
    ["behind its base", { behind: 1 }],
    ["compared without an answer", { behind: null }],
    ["of a fork's branch of the same name", { headRepo: "x/repo" }],
    ["of a branch no push run builds", { ref: "feature" }],
  ]) {
    test(`a pull request ${what} runs`, async () => {
      assert.equal((await resolve(trunkPullRequest(options)))[flag], true);
    });
  }

  test("the trunk's pull request runs when the comparison fails", async () => {
    const request = trunkPullRequest();
    request.github.rest.repos.compareCommitsWithBasehead = async () => {
      throw new Error("unavailable");
    };
    assert.equal((await resolve(request))[flag], true);
  });
}

/** The step writes its decision, and why, for each `[request, decision, summary]`. */
function testReport({ run, output, cases }) {
  for (const [request, decision, summary] of cases) {
    test(`the step reports ${output} ${decision} and its reason`, async () => {
      const { core, written } = fakeCore();
      await run({ ...request, core });
      assert.deepEqual(written.outputs, { [output]: decision });
      assert.match(written.summary, summary);
    });
  }
}

/** Verifies input and non-input file classifications, plus an optional rename case. */
function testInputScope({ isInput, scopeForFiles, flag, inputs, skips, renamed }) {
  test("a pull request classifies input and non-input files", () => {
    for (const file of inputs) {
      assert.equal(isInput(file), true, file);
      assert.equal(scopeForFiles(listed("README.md", file), 2)[flag], true, file);
    }
    for (const file of skips) {
      assert.equal(isInput(file), false, file);
      assert.equal(scopeForFiles(listed(file), 1)[flag], false, file);
    }
    assert.equal(scopeForFiles(listed(...skips), skips.length)[flag], false);
    if (renamed !== undefined) assert.equal(scopeForFiles([renamed], 1)[flag], true);
  });
}

/** Checks that a required workflow stays unfiltered, single-job, read-only, and secret-free. */
function assertRequiredWorkflow(workflow, { job, permissions }) {
  const triggers = section(workflow, "on");
  assert.match(triggers, /^ {2}pull_request:/mu);
  assert.match(triggers, /^ {2}workflow_dispatch:$/mu);
  assert.doesNotMatch(triggers, /paths(?:-ignore)?:/u);
  assert.equal(section(workflow, "permissions").trim(), permissions);
  assert.doesNotMatch(workflow, /\$\{\{[^}]*\bsecrets\b/u);
  const jobs = section(workflow, "jobs");
  assert.deepEqual(jobs.match(/^ {2}[\w-]+:$/gmu), [`  ${job}:`]);
  assert.doesNotMatch(jobs, /^ {4}(?:name|if):/mu);
}

module.exports = {
  assertRequiredWorkflow,
  fakeCore,
  jobSteps,
  listed,
  pullRequest,
  readRepo,
  section,
  testFileList,
  testInputScope,
  testReport,
  testRunsByDefault,
  testTrunk,
  trunkPullRequest,
};
