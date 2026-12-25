"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { isBuildInput } = require("./container-image-scope.cjs");
const {
  PUSH_BUILT_BRANCHES,
  resolveQualityScope,
  runQualityScope,
} = require("./trunk-push-scope.cjs");

const readWorkflow = (name) =>
  fs.readFileSync(path.join(__dirname, "..", "workflows", name), "utf8");
const ciWorkflow = readWorkflow("ci.yml");
const containerWorkflow = readWorkflow("container-image.yml");

const section = (workflow, name) => {
  const start = workflow.indexOf(`\n${name}:\n`);
  assert.notEqual(start, -1, `${name}: missing`);
  const body = workflow.slice(start + name.length + 3);
  const next = body.search(/^\S/mu);
  return next === -1 ? body : body.slice(0, next);
};

const ciSteps = () =>
  section(ciWorkflow, "jobs")
    .split(/^ {4}steps:\n/mu)[1]
    .split(/^ {6}- /mu)
    .slice(1);

function trunkPullRequest({ behind = 0, headRepo = "owner/repo", ref = PUSH_BUILT_BRANCHES[0] }) {
  const compared = [];
  const github = {
    rest: {
      repos: {
        async compareCommitsWithBasehead({ basehead }) {
          compared.push(basehead);
          return { data: { behind_by: behind } };
        },
      },
    },
  };
  const context = {
    eventName: "pull_request",
    repo: { owner: "owner", repo: "repo" },
    payload: {
      pull_request: {
        head: { ref, sha: "head-sha", repo: { full_name: headRepo } },
        base: { ref: "main", repo: { full_name: "owner/repo" } },
      },
    },
  };
  return { github, context, compared };
}

function fakeCore() {
  const written = { outputs: {}, summary: "" };
  const core = {
    setOutput(name, value) {
      written.outputs[name] = value;
    },
    info() {},
    summary: {
      addRaw(text) {
        written.summary += text;
        return core.summary;
      },
      async write() {},
    },
  };
  return { core, written };
}

test("the trunk's pull request leaves quality to the push run for the same tree", async () => {
  const { compared, ...request } = trunkPullRequest({});
  const scope = await resolveQualityScope(request);
  assert.equal(scope.shouldRun, false);
  assert.match(scope.reason, /push run/u);
  assert.deepEqual(compared, ["main...head-sha"]);
});

test("the trunk's pull request runs quality when the push run covers another tree", async () => {
  assert.equal((await resolveQualityScope(trunkPullRequest({ behind: 1 }))).shouldRun, true);
  assert.equal((await resolveQualityScope(trunkPullRequest({ behind: null }))).shouldRun, true);
  assert.equal(
    (await resolveQualityScope(trunkPullRequest({ headRepo: "x/repo" }))).shouldRun,
    true,
  );
  assert.equal((await resolveQualityScope(trunkPullRequest({ ref: "feature" }))).shouldRun, true);
});

test("the trunk's pull request runs quality when the comparison fails or payload is missing", async () => {
  const request = trunkPullRequest({});
  request.github.rest.repos.compareCommitsWithBasehead = async () => {
    throw new Error("unavailable");
  };
  assert.equal((await resolveQualityScope(request)).shouldRun, true);
  assert.equal(
    (
      await resolveQualityScope({
        github: request.github,
        context: { eventName: "pull_request", repo: {}, payload: {} },
      })
    ).shouldRun,
    true,
  );
});

test("push and manual runs always verify without comparing commits", async () => {
  for (const eventName of ["push", "workflow_dispatch"]) {
    const { compared, github } = trunkPullRequest({});
    const scope = await resolveQualityScope({ github, context: { eventName, payload: {} } });
    assert.equal(scope.shouldRun, true);
    assert.deepEqual(compared, []);
  }
});

test("runQualityScope writes should_run output and summary", async () => {
  for (const [behind, expected, heading] of [
    [0, "false", /Quality suite skipped/u],
    [1, "true", /Full quality suite/u],
  ]) {
    const { core, written } = fakeCore();
    await runQualityScope({ ...trunkPullRequest({ behind }), core });
    assert.deepEqual(written.outputs, { should_run: expected });
    assert.match(written.summary, heading);
  }
});

test("every branch left to its push run has one in both ci.yml and container-image.yml", () => {
  for (const [name, workflow] of [
    ["ci.yml", ciWorkflow],
    ["container-image.yml", containerWorkflow],
  ]) {
    const [, branches] = /^ {4}branches: (\[.+\])$/mu.exec(section(workflow, "on"));
    for (const branch of PUSH_BUILT_BRANCHES) {
      assert.ok(JSON.parse(branches).includes(branch), `${name} missing ${branch}`);
    }
  }
});

test("trunk-push-scope.cjs is a container-image build input", () => {
  assert.equal(isBuildInput(".github/scripts/trunk-push-scope.cjs"), true);
});

test("ci.yml always reports the required quality check and guards every later step", () => {
  const triggers = section(ciWorkflow, "on");
  assert.match(triggers, /^ {2}pull_request:$/mu);
  assert.match(triggers, /^ {2}workflow_dispatch:$/mu);
  assert.doesNotMatch(triggers, /paths(?:-ignore)?:/u);
  assert.equal(section(ciWorkflow, "permissions").trim(), "contents: read");
  assert.doesNotMatch(ciWorkflow, /\$\{\{[^}]*\bsecrets\b/u);

  const jobs = section(ciWorkflow, "jobs");
  assert.deepEqual(jobs.match(/^ {2}[\w-]+:$/gmu), ["  quality:"]);
  assert.doesNotMatch(jobs, /^ {4}(?:name|if):/mu);

  const [checkout, scope, ...pipeline] = ciSteps();
  assert.match(checkout, /^uses: actions\/checkout@/u);
  assert.match(scope, /^ {8}id: scope$/mu);
  assert.match(scope, /uses: actions\/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3/u);
  assert.match(scope, /trunk-push-scope\.cjs/u);
  assert.doesNotMatch(scope, /^ {8}(?:if|continue-on-error):/mu);
  assert.equal(pipeline.length, 8);
  for (const step of pipeline) {
    assert.match(step, /^ {8}if: steps\.scope\.outputs\.should_run != 'false'/mu);
  }
});
