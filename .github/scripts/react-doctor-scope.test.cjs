"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isScanInput,
  resolveScope: resolve,
  run,
  scopeForFiles,
} = require("./react-doctor-scope.cjs");
const {
  fakeCore,
  listed,
  pullRequest,
  readRepo,
  section,
  testFileList,
  testRunsByDefault,
} = require("./workflow-test-helpers.cjs");

const workflow = readRepo(".github/workflows/react-doctor.yml");

const SCANS = [
  "src/app/en/page.tsx",
  "src/platform/json.ts",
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
  ".github/scripts/pr-scope.cjs",
  ".github/scripts/react-doctor-scope.cjs",
];

const SKIPS = [
  "README.md",
  "AWS.md",
  ".github/workflows/ci.yml",
  ".github/workflows/container-image.yml",
  ".github/trivy-secret.yaml",
  "medplum/importer/legacy/export.sql",
  "Dockerfile",
  ".dockerignore",
  "ui-reference/README.md",
];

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
  const files = [{ filename: "docs/old.md", previous_filename: "src/design/ui/old.tsx" }];
  assert.equal(scopeForFiles(files, 1).shouldScan, true);
});

testRunsByDefault({ resolve, flag: "shouldScan" });
testFileList({ resolve, scopeForFiles, flag: "shouldScan" });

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

test("a scanned pull request does not post a Skipped React Doctor commit status", async () => {
  const { core, written } = fakeCore();
  const request = pullRequest(listed("src/app/page.tsx"));
  await run({ ...request, core });
  assert.deepEqual(written.outputs, { should_scan: "true" });
  assert.equal(request.statuses.length, 0);
});

test("the workflow keeps react-doctor always reporting with no path filter", () => {
  const triggers = section(workflow, "on");
  assert.doesNotMatch(triggers, /paths(?:-ignore)?:/u);
  assert.match(workflow, /^ {2}react-doctor:$/mu);
  assert.match(workflow, /pr-scope\.cjs/u);
  assert.match(workflow, /react-doctor-scope\.cjs/u);
  assert.match(workflow, /^ {8}id: scope$/mu);
});
