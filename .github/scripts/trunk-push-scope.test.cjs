"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const { isBuildInput } = require("./container-image-scope.cjs");
const {
  PUSH_BUILT_BRANCHES,
  resolveQualityScope: resolve,
  runQualityScope: run,
} = require("./trunk-push-scope.cjs");
const {
  jobSteps,
  readRepo,
  section,
  testReport,
  testRunsByDefault,
  testTrunk,
  trunkPullRequest,
} = require("./workflow-test-helpers.cjs");

const ciWorkflow = readRepo(".github/workflows/ci.yml");
const containerWorkflow = readRepo(".github/workflows/container-image.yml");
const ciSteps = () => jobSteps(ciWorkflow);

testRunsByDefault({ resolve, flag: "shouldRun" });
testTrunk({ resolve, flag: "shouldRun" });
testReport({
  run,
  output: "should_run",
  cases: [
    [trunkPullRequest(), "false", /Quality suite skipped/u],
    [trunkPullRequest({ behind: 1 }), "true", /Full quality suite/u],
  ],
});

test("every branch left to its push run has one in each workflow that leaves it", () => {
  for (const [name, workflow] of [
    ["ci.yml", ciWorkflow],
    ["container-image.yml", containerWorkflow],
    ["medplum-integration.yml", readRepo(".github/workflows/medplum-integration.yml")],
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
