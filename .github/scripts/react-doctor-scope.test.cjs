"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  MAX_LISTED_FILES,
  isScanInput,
  resolveScope,
  run,
  scopeForFiles,
} = require("./react-doctor-scope.cjs");

const ROOT = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const workflow = read(".github/workflows/react-doctor.yml");

const SCANS = [
  "src/app/en/page.tsx",
  "src/lib/util.ts",
  "src/app/globals.css",
  "scripts/check.mjs",
  ".github/scripts/helper.cjs",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "next.config.ts",
  "postcss.config.mjs",
  ".oxlintrc.json",
  "react-doctor.config.json",
  ".github/workflows/react-doctor.yml",
  ".github/scripts/react-doctor-scope.cjs",
];

const SKIPS = [
  "README.md",
  "AGENTS.md",
  "docs/initiatives/AWS-ACCESS.md",
  ".github/workflows/ci.yml",
  ".github/workflows/container-image.yml",
  ".github/trivy-secret.yaml",
  "supabase/migrations/20260101000000_example.sql",
  "Dockerfile",
  ".dockerignore",
  "ui-reference/README.md",
];

const listed = (...names) => names.map((filename) => ({ filename }));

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

for (const file of SCANS) {
  test(`${file} runs React Doctor`, () => {
    assert.equal(isScanInput(file), true);
    assert.equal(scopeForFiles(listed("README.md", file), 2).shouldScan, true);
  });
}

for (const file of SKIPS) {
  test(`${file} fast-passes React Doctor`, () => {
    assert.equal(isScanInput(file), false);
    assert.equal(scopeForFiles(listed(file), 1).shouldScan, false);
  });
}

test("a renamed source file still scans", () => {
  const files = [{ filename: "docs/old.md", previous_filename: "src/components/Old.tsx" }];
  assert.equal(scopeForFiles(files, 1).shouldScan, true);
});

test("an empty, truncated, incomplete, malformed, or failed list scans", async () => {
  const docs = (count) => Array.from({ length: count }, (_, i) => ({ filename: `docs/${i}.md` }));
  assert.equal(scopeForFiles(docs(MAX_LISTED_FILES - 1), MAX_LISTED_FILES - 1).shouldScan, false);
  assert.equal(scopeForFiles(docs(MAX_LISTED_FILES), MAX_LISTED_FILES).shouldScan, true);
  assert.equal(scopeForFiles([], 0).shouldScan, true);
  assert.equal(scopeForFiles(docs(2), 3).shouldScan, true);
  assert.equal(scopeForFiles([{}], 1).shouldScan, true);

  const { github, context } = pullRequest(listed("README.md"));
  github.paginate = async () => {
    throw Object.assign(new Error("secret details"), { status: 502 });
  };
  const scope = await resolveScope({ github, context });
  assert.equal(scope.shouldScan, true);
  assert.match(scope.reason, /HTTP 502/u);
  assert.doesNotMatch(scope.reason, /secret details/u);
});

test("push and manual runs always scan without listing files", async () => {
  for (const eventName of ["push", "workflow_dispatch"]) {
    const { github, calls } = pullRequest(listed("README.md"));
    const scope = await resolveScope({ github, context: { eventName, payload: {} } });
    assert.equal(scope.shouldScan, true);
    assert.deepEqual(calls, []);
  }
});

test("a fast-passed pull request posts a Skipped React Doctor commit status", async () => {
  const { core, written } = fakeCore();
  const request = pullRequest(listed("README.md"));
  await run({ ...request, core });
  assert.deepEqual(written.outputs, { should_scan: "false" });
  assert.equal(request.statuses.length, 1);
  assert.equal(request.statuses[0].context, "React Doctor");
  assert.equal(request.statuses[0].state, "success");
  assert.match(request.statuses[0].description, /^Skipped/u);
  assert.equal(request.statuses[0].sha, "abc123");
});

test("the workflow keeps react-doctor always reporting with no path filter", () => {
  const lines = workflow.split("\n");
  const start = lines.indexOf("on:");
  assert.notEqual(start, -1);
  const length = lines.slice(start + 1).findIndex((line) => /^\S/u.test(line));
  const triggers = lines
    .slice(start + 1, length === -1 ? undefined : start + 1 + length)
    .join("\n");
  assert.doesNotMatch(triggers, /paths(?:-ignore)?:/u);
  assert.match(workflow, /^ {2}react-doctor:$/mu);
  assert.match(workflow, /react-doctor-scope\.cjs/u);
  assert.match(workflow, /^ {8}id: scope$/mu);
});
