"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  isTestInput,
  resolveScope,
  run,
  scopeForFiles,
} = require("./medplum-integration-scope.cjs");
const { PUSH_BUILT_BRANCHES } = require("./trunk-push-scope.cjs");
const {
  fakeCore,
  jobSteps,
  listed,
  pullRequest,
  readRepo,
  section: workflowSection,
  trunkPullRequest,
} = require("./workflow-test-helpers.cjs");

const workflow = readRepo(".github/workflows/medplum-integration.yml");
const section = (key) => workflowSection(workflow, key);
const config = JSON.parse(readRepo("test/integration/medplum.config.json"));

const TESTS = [
  "src/platform/medplum/command.ts",
  "src/domains/scheduling/server/visits.ts",
  "src/portal/shell/SaveConfirmation.tsx",
  "src/app/api/ready/route.ts",
  "src/proxy.ts",
  "medplum/definitions/patient.json",
  "workers/routine/handler.ts",
  "scripts/demo-data/generate.mjs",
  "test/integration/timing.test.ts",
  "package-lock.json",
  ".nvmrc",
  ".github/workflows/medplum-integration.yml",
  ".github/scripts/medplum-integration-scope.cjs",
  ".github/scripts/pr-scope.cjs",
];
const SKIPS = [
  "README.md",
  "src/site/localization/dictionaries/es.ts",
  "src/design/ui/button.tsx",
  "public/images/brand/header-logo-fdhs.webp",
  "docs/medplum-port-map.md",
  "Dockerfile",
  ".github/workflows/ci.yml",
  ".github/scripts/medplum-integration-scope.test.cjs",
];

test("a pull request runs the suites when it changes something they load", () => {
  for (const file of TESTS) {
    assert.equal(isTestInput(file), true, file);
    assert.equal(scopeForFiles(listed("README.md", file), 2).shouldTest, true, file);
  }
  for (const file of SKIPS) assert.equal(isTestInput(file), false, file);
  assert.equal(scopeForFiles(listed(...SKIPS), SKIPS.length).shouldTest, false);
  assert.equal(scopeForFiles(listed("README.md"), 2).shouldTest, true, "an incomplete list");
});

test("pushes, manual runs and a trunk its push run doesn't cover run the suites", async () => {
  for (const eventName of ["push", "workflow_dispatch"]) {
    const { github } = pullRequest(listed("README.md"));
    const scope = await resolveScope({ github, context: { eventName, payload: {} } });
    assert.equal(scope.shouldTest, true);
  }
  const [ref] = PUSH_BUILT_BRANCHES;
  assert.equal((await resolveScope(trunkPullRequest({ ref }))).shouldTest, false);
  assert.equal((await resolveScope(trunkPullRequest({ ref, behind: 1 }))).shouldTest, true);
});

test("the step reports its decision and reason", async () => {
  for (const [file, output, heading] of [
    ["README.md", "false", /Medplum suites skipped/u],
    ["src/proxy.ts", "true", /src\/proxy\.ts/u],
  ]) {
    const { core, written } = fakeCore();
    await run({ ...pullRequest(listed(file)), core });
    assert.deepEqual(written.outputs, { should_test: output });
    assert.match(written.summary, heading);
  }
});

test("the workflow always reports the required check, read-only and without secrets", () => {
  const triggers = section("on");
  assert.match(triggers, /^ {2}pull_request:\n {2}\w/mu);
  assert.match(triggers, /^ {2}workflow_dispatch:$/mu);
  assert.doesNotMatch(triggers, /paths(?:-ignore)?:/u);
  assert.equal(section("permissions").trim(), "contents: read\n  pull-requests: read");
  assert.doesNotMatch(workflow, /\$\{\{[^}]*\bsecrets\b|github\.token|GITHUB_TOKEN/u);
  assert.equal(workflow.split("actions/checkout@").length, 3);
  assert.equal(workflow.split("persist-credentials: false").length, 3);

  const jobs = section("jobs");
  assert.deepEqual(jobs.match(/^ {2}[\w-]+:$/gmu), ["  medplum-integration:"]);
  assert.doesNotMatch(jobs, /^ {4}(?:name|if):/mu);
  const [, scope, ...suites] = jobSteps(workflow);
  assert.doesNotMatch(scope, /^ {8}(?:if|continue-on-error):/mu);
  for (const step of suites) {
    assert.match(step, /^ {8}if: .*steps\.scope\.outputs\.should_test != 'false'/mu);
    assert.doesNotMatch(step, /continue-on-error/u);
  }
});

test("every server is pinned to one image, and Medplum to the reviewed release", () => {
  const images = [...workflow.matchAll(/^ {6}([A-Z]+)_IMAGE: (.+)$/gmu)];
  assert.deepEqual(
    images.map(([, name]) => name),
    ["MEDPLUM", "POSTGRES", "VALKEY", "DYNAMODB"],
  );
  for (const [, name, image] of images) {
    assert.match(image, /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/u, name);
    assert.equal(workflow.split(`"$${name}_IMAGE"`).length, 2, name);
  }
  const { devDependencies, dependencies } = JSON.parse(readRepo("package.json"));
  assert.ok(images[0][2].includes(`:${dependencies["@medplum/core"]}@`));
  assert.equal(devDependencies["@medplum/definitions"], dependencies["@medplum/core"]);
});

test("the suites get every address they ask for, and the passwords the servers have", () => {
  const directory = path.join(__dirname, "..", "..", "test", "integration");
  const asked = fs
    .readdirSync(directory)
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) => [
      ...fs.readFileSync(path.join(directory, file), "utf8").matchAll(/"([A-Z_]+) must name /gu),
    ])
    .map(([, name]) => name);
  assert.deepEqual([...new Set(asked)].toSorted(), [
    "MEDPLUM_TEST_BASE_URL",
    "WGI_DYNAMODB_ENDPOINT",
    "WGI_FORMER_DATABASE_SERVER",
  ]);
  const suite = jobSteps(workflow).find((step) => step.includes("npm run test:integration\n"));
  for (const name of asked) assert.match(suite, new RegExp(`^ {10}${name}: \\S+$`, "mu"), name);
  assert.ok(suite.includes(`MEDPLUM_TEST_BASE_URL: ${config.baseUrl}\n`));
  assert.ok(suite.includes(`MEDPLUM_TEST_ADMIN_EMAIL: ${config.defaultSuperAdminEmail}\n`));
  assert.ok(suite.includes(`MEDPLUM_TEST_ADMIN_PASSWORD: ${config.defaultSuperAdminPassword}\n`));
  const { username, password, host, port } = config.database;
  assert.ok(suite.includes(`postgres://${username}:${password}@${host}:${port}\n`));
});

test("the former portal comes from the commit its builder names", () => {
  const [, short] = /^const BASELINE = "([0-9a-f]+)";$/mu.exec(
    readRepo("medplum/importer/legacy/former-portal.ts"),
  );
  const [, ref] = /^ {10}ref: ([0-9a-f]{40})$/mu.exec(workflow);
  assert.ok(ref.startsWith(short));
});

test("dependencies come from the cache entry that ci.yml keeps", () => {
  const key = (source) => /^ {10}key: (node-modules-.+)$/mu.exec(source)[1];
  assert.equal(key(workflow), key(readRepo(".github/workflows/ci.yml")));
  assert.ok(key(workflow).includes(`-node${readRepo(".nvmrc").trim()}-`));
});
