"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  MAX_LISTED_FILES,
  PUSH_BUILT_BRANCHES,
  isBuildInput,
  resolveScope,
  run,
  scopeForFiles,
} = require("./container-image-scope.cjs");

const ROOT = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const workflow = read(".github/workflows/container-image.yml");

const BUILDS = [
  "Dockerfile",
  ".dockerignore",
  "package.json",
  "package-lock.json",
  "next.config.ts",
  "next.config.mjs",
  "tsconfig.json",
  "postcss.config.mjs",
  "src/app/api/health/route.ts",
  "src/app/globals.css",
  "public/images/brand/header-logo-fdhs.webp",
  "private/review-flyers/any-flyer.pdf",
  ".github/workflows/container-image.yml",
  ".github/scripts/container-image-scope.cjs",
  ".github/scripts/check-trivy-secret-canary.cjs",
  ".github/trivy-secret.yaml",
  ".trivyignore",
  "trivy.yaml",
];

const SKIPS = [
  "README.md",
  "AGENTS.md",
  "docs/initiatives/AWS-ACCESS.md",
  "docs/src/example.ts",
  "docs/package.json",
  "supabase/migrations/20260101000000_example.sql",
  "scripts/verify-schema.mjs",
  "test/unit/db/rpc.test.ts",
  "infra/Dockerfile",
  "ui-reference/README.md",
  ".github/workflows/ci.yml",
  ".github/scripts/container-image-scope.test.cjs",
  ".github/scripts/secret-scanning.test.cjs",
];

const listed = (...names) => names.map((filename) => ({ filename }));

function pullRequest(files, changedFiles = files.length) {
  const calls = [];
  const listFiles = () => {};
  return {
    calls,
    context: {
      eventName: "pull_request",
      repo: { owner: "owner", repo: "repo" },
      payload: { pull_request: { number: 7, changed_files: changedFiles } },
    },
    github: {
      rest: { pulls: { listFiles } },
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

/** The lines nested under a top-level workflow key. */
function section(key) {
  const lines = workflow.split("\n");
  const start = lines.indexOf(`${key}:`);
  assert.notEqual(start, -1, `${key} is missing`);
  const length = lines.slice(start + 1).findIndex((line) => /^\S/u.test(line));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join("\n");
}

/** Each step of the job, as text. */
const steps = () =>
  section("jobs")
    .split(/^ {4}steps:\n/mu)[1]
    .split(/^ {6}- /mu)
    .slice(1);

for (const file of BUILDS) {
  test(`${file} runs the full pipeline`, () => {
    assert.equal(isBuildInput(file), true);
    assert.equal(scopeForFiles(listed("README.md", file), 2).shouldBuild, true);
  });
}

for (const file of SKIPS) {
  test(`${file} does not need an image build`, () => {
    assert.equal(isBuildInput(file), false);
    assert.equal(scopeForFiles(listed(file), 1).shouldBuild, false);
  });
}

test("a file moved out of a build input still builds", () => {
  const files = [{ filename: "docs/old.ts", previous_filename: "src/lib/old.ts" }];
  assert.equal(scopeForFiles(files, 1).shouldBuild, true);
});

test("files Next.js traces from outside src are build inputs", () => {
  const traced = [...read("next.config.ts").matchAll(/\["\.\/([^"*]+)\*\*\/\*"\]/gu)];
  assert.ok(traced.length > 0);
  for (const [, directory] of traced) assert.equal(isBuildInput(`${directory}file`), true);
});

test("an empty, truncated, incomplete or malformed list builds", () => {
  const docs = (count) => Array.from({ length: count }, (_, i) => ({ filename: `docs/${i}.md` }));
  assert.equal(scopeForFiles(docs(MAX_LISTED_FILES - 1), MAX_LISTED_FILES - 1).shouldBuild, false);
  assert.equal(scopeForFiles(docs(MAX_LISTED_FILES), MAX_LISTED_FILES).shouldBuild, true);
  assert.equal(scopeForFiles([], 0).shouldBuild, true);
  assert.equal(scopeForFiles(undefined, 1).shouldBuild, true);
  assert.equal(scopeForFiles(docs(2), 3).shouldBuild, true);
  assert.equal(scopeForFiles(docs(2), undefined).shouldBuild, true);
  assert.equal(scopeForFiles([{}], 1).shouldBuild, true);
});

test("a pull request lists its own files, with pagination", async () => {
  const { github, context, calls } = pullRequest(listed("README.md"));
  assert.equal((await resolveScope({ github, context })).shouldBuild, false);
  assert.deepEqual(calls, [{ owner: "owner", repo: "repo", pull_number: 7, per_page: 100 }]);
});

test("a failed listing builds", async () => {
  const { github, context } = pullRequest(listed("README.md"));
  github.paginate = async () => {
    throw Object.assign(new Error("request details"), { status: 502 });
  };
  const scope = await resolveScope({ github, context });
  assert.equal(scope.shouldBuild, true);
  assert.match(scope.reason, /HTTP 502/u);
  assert.doesNotMatch(scope.reason, /request details/u);
});

/** The pull request that ships the portal trunk, `behind` commits behind its base. */
function trunkPullRequest({ behind = 0, headRepo = "owner/repo", ref = PUSH_BUILT_BRANCHES[0] }) {
  const request = pullRequest(listed("src/proxy.ts"));
  const compared = [];
  request.context.payload.pull_request.head = {
    ref,
    sha: "head-sha",
    repo: { full_name: headRepo },
  };
  request.context.payload.pull_request.base = { ref: "main", repo: { full_name: "owner/repo" } };
  request.github.rest.repos = {
    async compareCommitsWithBasehead({ basehead }) {
      compared.push(basehead);
      return { data: { behind_by: behind } };
    },
  };
  return { ...request, compared };
}

test("the trunk's pull request leaves the build to the push run for the same tree", async () => {
  const { compared, ...request } = trunkPullRequest({});
  const scope = await resolveScope(request);
  assert.equal(scope.shouldBuild, false);
  assert.match(scope.reason, /push run/u);
  assert.deepEqual(compared, ["main...head-sha"]);
});

test("the trunk's pull request builds when the push run covers another tree", async () => {
  assert.equal((await resolveScope(trunkPullRequest({ behind: 1 }))).shouldBuild, true);
  assert.equal((await resolveScope(trunkPullRequest({ behind: null }))).shouldBuild, true);
  // A fork's branch of the same name, or a branch no push run builds.
  assert.equal((await resolveScope(trunkPullRequest({ headRepo: "x/repo" }))).shouldBuild, true);
  assert.equal((await resolveScope(trunkPullRequest({ ref: "feature" }))).shouldBuild, true);
});

test("the trunk's pull request builds when the comparison fails", async () => {
  const request = trunkPullRequest({});
  request.github.rest.repos.compareCommitsWithBasehead = async () => {
    throw new Error("unavailable");
  };
  assert.equal((await resolveScope(request)).shouldBuild, true);
});

test("every branch left to its push run has one", () => {
  const [, branches] = /^ {4}branches: (\[.+\])$/mu.exec(section("on"));
  for (const branch of PUSH_BUILT_BRANCHES) assert.ok(JSON.parse(branches).includes(branch));
});

test("a pull request event without its payload builds", async () => {
  const { github } = pullRequest([]);
  const context = { eventName: "pull_request", repo: {}, payload: {} };
  assert.equal((await resolveScope({ github, context })).shouldBuild, true);
});

test("push and manual runs build without listing files", async () => {
  for (const eventName of ["push", "workflow_dispatch"]) {
    const { github, calls } = pullRequest(listed("README.md"));
    const scope = await resolveScope({ github, context: { eventName, payload: {} } });
    assert.equal(scope.shouldBuild, true);
    assert.deepEqual(calls, []);
  }
});

test("the step reports its decision and reason", async () => {
  for (const [file, output, heading] of [
    ["README.md", "false", /Image build skipped/u],
    ["src/proxy.ts", "true", /src\/proxy\.ts/u],
  ]) {
    const { core, written } = fakeCore();
    await run({ ...pullRequest(listed(file)), core });
    assert.deepEqual(written.outputs, { should_build: output });
    assert.match(written.summary, heading);
  }
});

test("a hostile file name cannot add lines or Markdown to the summary", async () => {
  const { core, written } = fakeCore();
  await run({ ...pullRequest(listed("src/a`\n::error::<img>")), core });
  assert.equal(written.outputs.should_build, "true");
  assert.doesNotMatch(written.summary, /\n|::|<|a`/u);
});

test("the workflow always reports the required check", () => {
  const triggers = section("on");
  assert.match(triggers, /^ {2}pull_request:$/mu);
  assert.match(triggers, /^ {2}workflow_dispatch:$/mu);
  assert.match(
    triggers,
    /^ {2}push:\n {4}branches: \["main", "portal\/appointment-workflow-experience"\]$/mu,
  );
  // A workflow filtered out by path never reports, so the check stays pending.
  assert.doesNotMatch(triggers, /paths(?:-ignore)?:/u);
  // `pull_request:` stays bare: the next line is another trigger.
  assert.match(triggers, /^ {2}pull_request:\n {2}\w/mu);

  const jobs = section("jobs");
  assert.deepEqual(jobs.match(/^ {2}[\w-]+:$/gmu), ["  container-image:"]);
  // No job-level name (it would rename the check) and no job-level condition.
  assert.doesNotMatch(jobs, /^ {4}(?:name|if):/mu);
});

test("the workflow is read-only and receives no secrets", () => {
  assert.equal(section("permissions").trim(), "contents: read\n  pull-requests: read");
  assert.doesNotMatch(workflow, /\$\{\{[^}]*\bsecrets\b/u);
});

test("only a false scope result skips the pipeline", () => {
  const [checkout, scope, ...pipeline] = steps();
  assert.match(checkout, /^uses: actions\/checkout@/u);
  assert.match(scope, /^ {8}id: scope$/mu);
  assert.match(scope, /container-image-scope\.cjs/u);
  assert.doesNotMatch(scope, /^ {8}(?:if|continue-on-error):/mu);
  assert.equal(pipeline.length, 6);

  // The route check and scans run together after the build itself succeeds, so
  // The scans still run even when a route check fails.
  const [build, ...checks] = pipeline;
  for (const step of [build]) {
    assert.match(step, /^ {8}if: steps\.scope\.outputs\.should_build != 'false'$/mu);
  }
  assert.match(build, /^ {8}id: build$/mu);
  for (const step of checks) {
    assert.match(
      step,
      /^ {8}if: \$\{\{ !cancelled\(\) && steps\.build\.outcome == 'success' \}\}$/mu,
    );
  }
});

test("Trivy caches outside the workspace", () => {
  const cacheSteps = steps().filter((step) => step.includes("trivy-image"));
  assert.ok(cacheSteps.length >= 2);
  const cacheAction = cacheSteps.find((step) => step.includes("uses: actions/cache@"));
  assert.ok(cacheAction);
  assert.match(cacheAction, /^ {10}path: \$\{\{ runner\.temp \}\}\//mu);
  assert.match(workflow, /--cache-dir "\$RUNNER_TEMP\/trivy-image"/u);
  assert.match(workflow, /--cache-dir "\$RUNNER_TEMP\/trivy-image-secret"/u);
});

test("CI runs every workflow script test", () => {
  assert.match(read(".github/workflows/ci.yml"), /node --test \.github\/scripts\/\*\.test\.cjs\b/u);
});
