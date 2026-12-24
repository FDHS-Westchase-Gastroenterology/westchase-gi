"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
  BLOCKED_LABEL,
  HEAD_WAIT_MS,
  MAIN_WAIT_MS,
  PR_CHECK_WORKFLOWS,
  PRODUCTION_REQUIRED_CHECKS,
  classifyDependabot,
  evaluateGate,
  mergeNextDependabot,
} = require("./dependency-automation.cjs");

const REPOSITORY = "owner/repo";
const HEAD_CHECKS = Object.keys(PR_CHECK_WORKFLOWS);
const WORKFLOW_DIR = path.join(__dirname, "..", "workflows");
const CONTROLLER_FILE = "dependabot-automerge.yml";

const signedCommit = (sha, login = "dependabot[bot]") => ({
  sha,
  author: { login },
  commit: {
    message:
      'build(deps): bump example\n\n---\nupdated-dependencies:\n- dependency-name: "@scope/example"\n  dependency-version: 1.0.1\n...\n',
    verification: { verified: true },
  },
});

const passingChecks = (names) =>
  names.map((name) => ({ name, status: "completed", conclusion: "success" }));

const passingStatuses = () => [
  { context: "Vercel", state: "success" },
  { context: "React Doctor", state: "success", description: "Skipped — no React files changed" },
];

function update(number, overrides = {}) {
  const sha = overrides.sha || `head-${number}`;
  return {
    number,
    state: "open",
    draft: false,
    user: { login: "dependabot[bot]" },
    base: { ref: "main" },
    head: {
      sha,
      ref: `dependabot/npm_and_yarn/example-${number}`,
      repo: { full_name: REPOSITORY },
    },
    body: "Bumps example from 1.0.0 to 1.0.1.",
    labels: [],
    mergeable: true,
    mergeable_state: "clean",
    files: ["package.json", "package-lock.json"],
    commits: [signedCommit(sha)],
    behind: false,
    checks: passingChecks(HEAD_CHECKS),
    statuses: passingStatuses(),
    ...overrides,
  };
}

// An in-memory GitHub. A dispatched check reports only after `clock.sleep`, and
// Only when `onSleep` says so, which is how late results are modelled.
function fakeGitHub({ pulls = [], mainChecks, onSleep = () => {}, mergeError, updateError } = {}) {
  const calls = [];
  const world = {
    calls,
    pulls,
    mainSha: "main-1",
    checks: { "main-1": mainChecks || passingChecks(PRODUCTION_REQUIRED_CHECKS) },
    statuses: { "main-1": passingStatuses() },
    messages: [],
    elapsed: 0,
  };
  for (const pull of pulls) {
    world.checks[pull.head.sha] = pull.checks;
    world.statuses[pull.head.sha] = pull.statuses;
  }
  const find = (number) => pulls.find((pull) => pull.number === number);
  const record =
    (name, effect = () => ({})) =>
    async (args) => {
      calls.push({ name, ...args });
      return { data: effect(args) };
    };
  const read = (name) => record(name);
  const lists = {
    list: () => pulls.filter((pull) => pull.state === "open"),
    listFiles: ({ pull_number: number }) => find(number).files.map((filename) => ({ filename })),
    listCommits: ({ pull_number: number }) => find(number).commits,
  };
  const listMethods = Object.fromEntries(Object.keys(lists).map((name) => [name, read(name)]));

  world.github = {
    paginate: async (method, args) => {
      const [name] = Object.entries(listMethods).find(([, candidate]) => candidate === method);
      calls.push({ name, ...args });
      return structuredClone(lists[name](args));
    },
    rest: {
      actions: { createWorkflowDispatch: record("dispatch") },
      checks: {
        listForRef: record("listChecks", ({ ref }) => ({ check_runs: world.checks[ref] || [] })),
      },
      issues: {
        addLabels: record("addLabels", ({ issue_number: number, labels }) => {
          find(number).labels.push(...labels.map((name) => ({ name })));
        }),
        removeLabel: record("removeLabel", ({ issue_number: number, name }) => {
          find(number).labels = find(number).labels.filter((label) => label.name !== name);
        }),
        createComment: record("comment"),
      },
      pulls: {
        ...listMethods,
        get: record("getPull", ({ pull_number: number }) => structuredClone(find(number))),
        updateBranch: record("updateBranch", ({ pull_number: number }) => {
          if (updateError) throw updateError;
          const pull = find(number);
          const sha = `${pull.head.sha}-refreshed`;
          pull.head.sha = sha;
          pull.commits.push(signedCommit(sha, "github-actions[bot]"));
          pull.behind = false;
        }),
        merge: record("merge", ({ pull_number: number, sha }) => {
          if (mergeError?.number === number) throw mergeError;
          assert.equal(sha, find(number).head.sha);
          find(number).state = "closed";
          world.mainSha = `merged-${number}`;
          for (const pull of pulls) pull.behind = true;
          return { merged: true, sha: world.mainSha };
        }),
      },
      repos: {
        getBranch: record("getMain", () => ({ commit: { sha: world.mainSha } })),
        getCombinedStatusForRef: record("listStatuses", ({ ref }) => ({
          statuses: world.statuses[ref] || [],
        })),
        compareCommitsWithBasehead: record("compare", ({ basehead }) => ({
          ahead_by: pulls.find(({ head }) => basehead.startsWith(`${head.sha}...`)).behind ? 1 : 0,
        })),
        createCommitStatus: record("status", ({ sha, context, state, description }) => {
          world.statuses[sha] = [
            ...(world.statuses[sha] || []).filter((status) => status.context !== context),
            { context, state, description },
          ];
        }),
      },
    },
  };
  world.clock = {
    now: () => world.elapsed,
    sleep: async (ms) => {
      world.elapsed += ms;
      onSleep(world);
    },
  };
  world.named = (name) => calls.filter((call) => call.name === name);
  world.dispatched = () => world.named("dispatch").map((call) => `${call.workflow_id}@${call.ref}`);
  world.run = () =>
    mergeNextDependabot({
      github: world.github,
      context: { repo: { owner: "owner", repo: "repo" }, runId: 1 },
      core: {
        notice: (message) => world.messages.push(message),
        warning: (message) => world.messages.push(message),
      },
      clock: world.clock,
    });
  return world;
}

function reportSuccess(world, sha, names = HEAD_CHECKS) {
  world.checks[sha] = passingChecks(names);
  world.statuses[sha] = passingStatuses();
}

const POST_MERGE = ["ci.yml@main", "react-doctor.yml@main", "production-verification.yml@main"];

// --- Admission policy -------------------------------------------------------

const classify = (pull) => classifyDependabot({ ...pull, pull, repository: REPOSITORY });

test("admits signed, manifest-only npm updates whatever their name or size", () => {
  assert.deepEqual(classify(update(1)), { eligible: true, reasons: [] });
  assert.equal(classify(update(1, { files: ["package-lock.json"] })).eligible, true);
  const refreshed = update(1, {
    sha: "merge",
    commits: [signedCommit("bump"), signedCommit("merge", "github-actions[bot]")],
  });
  assert.equal(classify(refreshed).eligible, true);
});

const INELIGIBLE = {
  "human author": { user: { login: "maintainer" } },
  "other base": { base: { ref: "release" } },
  "fork branch": { head: { ...update(1).head, repo: { full_name: "fork/repo" } } },
  "other ecosystem": { head: { ...update(1).head, ref: "dependabot/github_actions/checkout-6" } },
  "source change": { files: ["package.json", "src/app/page.tsx"] },
  "nested manifest": { files: ["tools/package.json"] },
  "no files": { files: [] },
  "human commit": { commits: [signedCommit("bump"), signedCommit("head-1", "maintainer")] },
  "unsigned commit": {
    commits: [
      {
        ...signedCommit("head-1"),
        commit: { ...signedCommit("head-1").commit, verification: { verified: false } },
      },
    ],
  },
  "first commit not from Dependabot": { commits: [signedCommit("head-1", "github-actions[bot]")] },
  "commit list from another head": { commits: [signedCommit("other")] },
  "missing metadata": {
    commits: [
      {
        ...signedCommit("head-1"),
        commit: { message: "bump", verification: { verified: true } },
      },
    ],
  },
  "npm maintainer change": { body: "<summary>Maintainer changes</summary>" },
  "missing body": { body: null },
};

for (const [name, overrides] of Object.entries(INELIGIBLE)) {
  test(`an ineligible update cannot merge: ${name}`, async () => {
    const pull = update(1, overrides);
    assert.equal(classify(pull).eligible, false);
    const world = fakeGitHub({ pulls: [pull] });
    await world.run();
    assert.deepEqual(world.named("merge"), []);
    assert.deepEqual(world.named("updateBranch"), []);
    assert.deepEqual(world.dispatched(), []);
  });
}

test("an ineligible update stays open, is flagged once, and does not hold the queue", async () => {
  const held = update(1, { body: "Maintainer changes" });
  const world = fakeGitHub({ pulls: [held, update(2)] });
  await world.run();
  assert.equal(held.state, "open");
  assert.deepEqual(held.labels, [{ name: BLOCKED_LABEL }]);
  const [status] = world.named("status");
  assert.equal(status.state, "failure");
  assert.match(status.description, /^Needs human review: npm maintainer/);
  assert.ok(status.description.length <= 140);
  assert.deepEqual(
    world.named("merge").map((call) => call.pull_number),
    [2],
  );

  world.mainSha = "main-1";
  await world.run();
  assert.equal(world.named("status").length, 1);
  assert.equal(world.named("addLabels").length, 1);
});

test("labels left by the retired review are cleared and grant nothing", async () => {
  const pull = update(1, {
    labels: [{ name: "dependencies" }, { name: "dependencies:auto-merge-ready" }],
    checks: [],
  });
  const world = fakeGitHub({ pulls: [pull] });
  await world.run();
  assert.deepEqual(pull.labels, [{ name: "dependencies" }]);
  assert.deepEqual(world.named("merge"), []);
});

// --- Gates ------------------------------------------------------------------

test("only a completed success satisfies a required check", async (t) => {
  const bad = {
    missing: null,
    queued: { status: "queued" },
    running: { status: "in_progress" },
    ...Object.fromEntries(
      ["failure", "skipped", "neutral", "cancelled", "timed_out", "stale", "action_required"].map(
        (conclusion) => [conclusion, { status: "completed", conclusion }],
      ),
    ),
  };
  for (const required of HEAD_CHECKS) {
    for (const [name, result] of Object.entries(bad)) {
      await t.test(`${required} ${name}`, async () => {
        const checks = passingChecks(HEAD_CHECKS).filter((check) => check.name !== required);
        if (result) checks.push({ name: required, ...result });
        assert.equal(evaluateGate(checks, passingStatuses()).passed, false);
        const world = fakeGitHub({ pulls: [update(1, { checks })] });
        await world.run();
        assert.deepEqual(world.named("merge"), []);
        assert.deepEqual(world.named("status"), [], "nothing is attested");
      });
    }
  }
});

test("Vercel and React Doctor statuses are required and must be clean", () => {
  const checks = passingChecks(HEAD_CHECKS);
  const gate = (context, replacement) =>
    evaluateGate(checks, [
      ...passingStatuses().filter((status) => status.context !== context),
      ...(replacement ? [{ context, ...replacement }] : []),
    ]);
  assert.equal(evaluateGate(checks, passingStatuses()).passed, true);
  for (const context of ["Vercel", "React Doctor"]) {
    assert.deepEqual(
      [gate(context).passed, gate(context).failed],
      [false, false],
      `${context} absent`,
    );
    assert.equal(gate(context, { state: "pending" }).passed, false);
    assert.equal(gate(context, { state: "failure" }).failed, true);
    assert.equal(gate(context, { state: "error" }).failed, true);
  }
  const doctor = (description) => gate("React Doctor", { state: "success", description }).passed;
  assert.equal(doctor("Score: 92/100 · 0 errors · 1 warning"), true);
  assert.equal(doctor("Score: 65/100 · 2 errors · 4 warnings"), false);
  assert.equal(doctor("Score: 65/100 · 10 errors"), false);
  assert.equal(doctor(undefined), false);
});

test("a rerun in progress makes the earlier success stale", () => {
  const checks = [
    ...passingChecks(HEAD_CHECKS).map((check) => ({
      ...check,
      completed_at: "2026-01-02T00:00:00Z",
    })),
    { name: "quality", status: "queued", started_at: null },
  ];
  assert.deepEqual(evaluateGate(checks, passingStatuses()).missing, ["quality=pending"]);

  const newest = [
    { name: "quality", status: "completed", conclusion: "success", completed_at: "2026-01-01" },
    { name: "quality", status: "completed", conclusion: "failure", completed_at: "2026-01-02" },
    ...passingChecks(HEAD_CHECKS.slice(1)),
  ];
  assert.deepEqual(evaluateGate(newest, passingStatuses()).missing, ["quality=failure"]);
});

test("Supabase Preview gates only the heads it reports on", () => {
  const checks = passingChecks(HEAD_CHECKS);
  const withCheck = (result) =>
    evaluateGate([...checks, { name: "Supabase Preview", ...result }], passingStatuses()).passed;
  for (const conclusion of ["success", "skipped", "neutral"]) {
    assert.equal(withCheck({ status: "completed", conclusion }), true, conclusion);
  }
  assert.equal(withCheck({ status: "completed", conclusion: "failure" }), false);
  assert.equal(withCheck({ status: "in_progress" }), false);
  const withStatus = (state) =>
    evaluateGate(checks, [...passingStatuses(), { context: "Supabase Preview", state }]).passed;
  assert.equal(withStatus("success"), true);
  assert.equal(withStatus("pending"), false);
});

// --- Queue progress ---------------------------------------------------------

test("no open Dependabot update costs one API call", async () => {
  const human = update(1, { user: { login: "maintainer" } });
  for (const pulls of [[], [human]]) {
    const world = fakeGitHub({ pulls });
    await world.run();
    assert.deepEqual(
      world.calls.map((call) => call.name),
      ["list"],
    );
  }
});

test("an update merges at its exact head once its checks pass", async () => {
  const world = fakeGitHub({ pulls: [update(1)] });
  await world.run();
  assert.deepEqual(
    world.named("merge").map(({ pull_number: number, sha }) => [number, sha]),
    [[1, "head-1"]],
  );
  assert.deepEqual(world.dispatched(), POST_MERGE, "no follow-up run when the queue is empty");
  assert.deepEqual(world.named("dispatch")[2].inputs, { expected_sha: "merged-1" });
});

test("a blocked head is re-attested in every required context, then merged", async () => {
  const pull = update(1, { mergeable_state: "blocked" });
  const world = fakeGitHub({ pulls: [pull] });
  await world.run();
  assert.deepEqual(
    world.named("status").map(({ sha, state, context }) => [sha, state, context]),
    HEAD_CHECKS.map((name) => ["head-1", "success", name]),
  );
  assert.equal(world.named("merge").length, 1);
});

test("a failing older update does not hold a green sibling", async () => {
  const failing = update(1, { statuses: [{ context: "Vercel", state: "failure" }] });
  const world = fakeGitHub({ pulls: [failing, update(2), update(3)] });
  await world.run();
  assert.deepEqual(
    world.named("merge").map((call) => call.pull_number),
    [2],
    "one merge per run",
  );
});

test("a rejected merge is labelled and skipped, then retried by a later run", async () => {
  const mergeError = Object.assign(new Error("Required status check is expected."), {
    status: 405,
    number: 1,
  });
  const rejected = update(1);
  const world = fakeGitHub({ pulls: [rejected, update(2)], mergeError });
  await world.run();
  assert.deepEqual(rejected.labels, [{ name: BLOCKED_LABEL }]);
  assert.deepEqual(
    world.named("merge").map((call) => call.pull_number),
    [1, 2],
  );

  const fault = fakeGitHub({
    pulls: [update(1)],
    mergeError: Object.assign(new Error("server"), { status: 500, number: 1 }),
  });
  await assert.rejects(fault.run(), /server/);
});

test("a refreshed branch merges after the checks this run dispatched", async () => {
  const pull = update(1, { behind: true });
  const world = fakeGitHub({
    pulls: [pull],
    onSleep: (state) => {
      if (state.dispatched().length === 3) reportSuccess(state, "head-1-refreshed");
    },
  });
  await world.run();
  assert.equal(world.named("updateBranch")[0].expected_head_sha, "head-1");
  assert.deepEqual(world.dispatched(), [
    ...Object.values(PR_CHECK_WORKFLOWS).map((file) => `${file}@${pull.head.ref}`),
    ...POST_MERGE,
  ]);
  assert.deepEqual(
    world.named("merge").map((call) => call.sha),
    ["head-1-refreshed"],
  );
});

test("a refreshed branch never merges on the old head's results", async () => {
  const world = fakeGitHub({ pulls: [update(1, { behind: true })] });
  await world.run();
  assert.deepEqual(world.named("merge"), []);
  assert.ok(world.elapsed <= HEAD_WAIT_MS, "the wait is bounded");
});

test("a refresh that picks up a foreign commit is flagged, not checked or merged", async () => {
  const pull = update(1, { behind: true });
  const world = fakeGitHub({ pulls: [pull] });
  const { updateBranch } = world.github.rest.pulls;
  world.github.rest.pulls.updateBranch = async (args) => {
    await updateBranch(args);
    pull.commits.push(signedCommit(pull.head.sha, "maintainer"));
  };
  await world.run();
  assert.deepEqual(world.dispatched(), []);
  assert.deepEqual(world.named("merge"), []);
  assert.deepEqual(pull.labels, [{ name: BLOCKED_LABEL }]);
});

test("a refresh GitHub rejects does not hold the queue or close the update", async () => {
  const pull = update(1, { behind: true });
  const world = fakeGitHub({
    pulls: [pull, update(2)],
    updateError: Object.assign(new Error("merge conflict"), { status: 422 }),
  });
  await world.run();
  assert.equal(pull.state, "open");
  assert.deepEqual(
    world.named("merge").map((call) => call.pull_number),
    [2],
  );
});

test("a server fault during a refresh fails the run instead of passing silently", async () => {
  const world = fakeGitHub({
    pulls: [update(1, { behind: true })],
    updateError: Object.assign(new Error("server"), { status: 500 }),
  });
  await assert.rejects(world.run(), /server/);
});

test("a conflicting update is left for Dependabot to rebase", async () => {
  const pull = update(1, { mergeable_state: "dirty", mergeable: false });
  const world = fakeGitHub({ pulls: [pull] });
  await world.run();
  assert.equal(pull.state, "open");
  assert.deepEqual(world.named("updateBranch"), []);
  assert.deepEqual(world.named("merge"), []);
});

test("a check that outlasts one run is picked up by the next", async () => {
  const pull = update(1, { behind: true });
  const world = fakeGitHub({
    pulls: [pull],
    onSleep: (state) => {
      reportSuccess(state, "head-1-refreshed");
      state.statuses["head-1-refreshed"] = [
        { context: "Vercel", state: "pending" },
        passingStatuses()[1],
      ];
    },
  });
  await world.run();
  assert.deepEqual(world.named("merge"), []);

  reportSuccess(world, "head-1-refreshed");
  await world.run();
  assert.equal(world.named("merge").length, 1);
  assert.equal(world.named("updateBranch").length, 1);
});

test("an interrupted refresh is resumed by starting only the checks that never ran", async () => {
  const pull = update(1, {
    sha: "merge",
    commits: [signedCommit("bump"), signedCommit("merge", "github-actions[bot]")],
    checks: passingChecks(["quality"]),
  });
  const world = fakeGitHub({
    pulls: [pull],
    onSleep: (state) => reportSuccess(state, "merge"),
  });
  await world.run();
  assert.deepEqual(world.dispatched(), [
    `react-doctor.yml@${pull.head.ref}`,
    `supabase-dependency-integration.yml@${pull.head.ref}`,
    ...POST_MERGE,
  ]);
  assert.equal(world.named("merge").length, 1);
});

test("missing checks on Dependabot's own head are not dispatched or waited for", async () => {
  const world = fakeGitHub({ pulls: [update(1, { checks: [] })] });
  await world.run();
  assert.deepEqual(world.dispatched(), []);
  assert.equal(world.elapsed, 0);
});

test("a main that moves during the wait stops the merge", async () => {
  const world = fakeGitHub({
    pulls: [update(1, { behind: true })],
    onSleep: (state) => {
      reportSuccess(state, "head-1-refreshed");
      state.mainSha = "main-2";
    },
  });
  await world.run();
  assert.deepEqual(world.named("merge"), []);
});

// --- Post-merge verification ------------------------------------------------

test("nothing merges until every post-merge check on main succeeds", async (t) => {
  for (const name of PRODUCTION_REQUIRED_CHECKS) {
    for (const conclusion of ["failure", "skipped", "cancelled"]) {
      await t.test(`${name} ${conclusion}`, async () => {
        const mainChecks = [
          ...passingChecks(PRODUCTION_REQUIRED_CHECKS).filter((check) => check.name !== name),
          { name, status: "completed", conclusion },
        ];
        const world = fakeGitHub({ pulls: [update(1)], mainChecks });
        await world.run();
        assert.deepEqual(world.named("getPull"), []);
        assert.deepEqual(world.named("merge"), []);
        assert.equal(world.elapsed, 0, "a final failure is not waited on");
      });
    }
    await t.test(`${name} missing`, async () => {
      const mainChecks = passingChecks(
        PRODUCTION_REQUIRED_CHECKS.filter((required) => required !== name),
      );
      const world = fakeGitHub({ pulls: [update(1)], mainChecks });
      await world.run();
      assert.deepEqual(world.named("merge"), []);
      assert.ok(world.elapsed > 0 && world.elapsed <= MAIN_WAIT_MS, "the wait is bounded");
    });
  }
});

test("each merge queues one follow-up that verifies main before the next merge", async () => {
  const pulls = [update(1), update(2)];
  const world = fakeGitHub({ pulls });
  await world.run();
  assert.deepEqual(world.dispatched(), [...POST_MERGE, `${CONTROLLER_FILE}@main`]);

  // The follow-up: main is unverified, so it must not merge.
  await world.run();
  assert.equal(world.named("merge").length, 1);

  // Once main verifies, the sibling is refreshed, checked, and merged.
  reportSuccess(world, "merged-1", PRODUCTION_REQUIRED_CHECKS);
  world.clock.sleep = async (ms) => {
    world.elapsed += ms;
    reportSuccess(world, "head-2-refreshed");
  };
  await world.run();
  assert.deepEqual(
    world.named("merge").map((call) => call.sha),
    ["head-1", "head-2-refreshed"],
  );
  assert.equal(
    world.dispatched().filter((call) => call.startsWith(CONTROLLER_FILE)).length,
    1,
    "the chain ends with the queue",
  );
});

test("a run that merges nothing never queues another run", async () => {
  const world = fakeGitHub({ pulls: [update(1, { checks: [] }), update(2, { draft: true })] });
  await world.run();
  assert.deepEqual(world.dispatched(), []);
});

test("a post-merge dispatch failure is retried, reported, and fails the run", async () => {
  const world = fakeGitHub({ pulls: [update(1)] });
  let attempts = 0;
  world.github.rest.actions.createWorkflowDispatch = async ({ workflow_id: file }) => {
    if (file !== "production-verification.yml") return;
    attempts += 1;
    throw new Error("unavailable");
  };
  await assert.rejects(world.run(), /production-verification\.yml: unavailable/);
  assert.equal(attempts, 3);
  assert.match(world.named("comment")[0].body, /Post-merge dispatch warning/);
});

// --- Workflow files ---------------------------------------------------------

const workflows = Object.fromEntries(
  fs
    .readdirSync(WORKFLOW_DIR)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => [file, fs.readFileSync(path.join(WORKFLOW_DIR, file), "utf8")]),
);
const controller = workflows[CONTROLLER_FILE];
const workflowName = (source) => source.match(/^name: (.+)$/m)[1];
const subscriptions = () =>
  controller
    .match(/^ {4}workflows:\n((?: {6}- .+\n)+)/m)[1]
    .trim()
    .split("\n")
    .map((line) => line.trim().slice(2));

test("the controller subscribes to exactly the workflows that report required checks", () => {
  assert.deepEqual(
    subscriptions().toSorted(),
    Object.values(PR_CHECK_WORKFLOWS)
      .map((file) => workflowName(workflows[file]))
      .toSorted(),
  );
});

test("every dispatched workflow accepts a dispatch and reports its check", () => {
  const reported = { ...PR_CHECK_WORKFLOWS, production: "production-verification.yml" };
  for (const [check, file] of Object.entries(reported)) {
    assert.match(workflows[file], /^ {2}workflow_dispatch:/m, file);
    assert.match(workflows[file], new RegExp(`^(?: {2}${check}:| {4}name: ${check})$`, "m"), file);
  }
  assert.match(controller, /^ {2}workflow_dispatch:/m);
});

test("only Dependabot branches create controller runs, at most one a day otherwise", () => {
  assert.match(controller, /^ {4}branches: \["dependabot\/\*\*"\]$/m);
  const crons = [...controller.matchAll(/cron: "(\S+) (\S+) (\S+) (\S+) (\S+)"/g)];
  assert.equal(crons.length, 1);
  assert.match(crons[0][1], /^\d+$/);
  assert.match(crons[0][2], /^\d+$/);
});

test("the job guard skips work that cannot advance an update, whoever triggered it", () => {
  const expression = controller.match(/^ {4}if: >-\n((?: {6}.+\n)+)/m)[1];
  const runs = (github) =>
    vm.runInNewContext(expression.replaceAll("\n", " "), {
      github: { repository: REPOSITORY, ...github },
    });
  const completed = (conclusion, fullName = REPOSITORY, actor = "dependabot[bot]") =>
    runs({
      event_name: "workflow_run",
      actor,
      event: { workflow_run: { conclusion, head_repository: { full_name: fullName } } },
    });
  for (const actor of ["dependabot[bot]", "github-actions[bot]", "maintainer"]) {
    assert.equal(completed("success", REPOSITORY, actor), true, actor);
  }
  for (const conclusion of ["failure", "cancelled", "skipped", "startup_failure"]) {
    assert.equal(completed(conclusion), false, conclusion);
  }
  assert.equal(completed("success", "fork/repo"), false);
  assert.equal(runs({ event_name: "schedule", event: {} }), true);
  assert.equal(runs({ event_name: "workflow_dispatch", event: {} }), true);
});

test("a skipped run cannot displace a queued one, and waits fit the job timeout", () => {
  assert.doesNotMatch(controller, /^concurrency:/m);
  assert.match(
    controller,
    /^ {4}concurrency:\n {6}group: dependabot-auto-merge\n {6}cancel-in-progress: false$/m,
  );
  const minutes = Number(controller.match(/timeout-minutes: (\d+)/)[1]);
  assert.ok(minutes * 60_000 >= MAIN_WAIT_MS + HEAD_WAIT_MS + 5 * 60_000);
});

test("the privileged controller runs only trusted main code", () => {
  assert.deepEqual(
    [...controller.matchAll(/^\s+ref: (.+)$/gm)].map(([, ref]) => ref),
    ["main"],
  );
  assert.match(controller, /persist-credentials: false/);
  assert.doesNotMatch(controller, /secrets\.|github\.event\.\S*(?:head_sha|head_branch)/);
  for (const [file, source] of Object.entries(workflows)) {
    // GitHub refuses this trigger on public repositories by default.
    assert.doesNotMatch(source, /pull_request_target/, file);
  }
});

test("the retired Codex review leaves nothing behind", () => {
  const root = path.join(__dirname, "..");
  assert.equal(fs.existsSync(path.join(root, "codex")), false);
  const sources = [
    ...Object.values(workflows),
    fs.readFileSync(path.join(__dirname, "dependency-automation.cjs"), "utf8"),
    fs.readFileSync(path.join(root, "..", "CONTRIBUTING.md"), "utf8"),
  ].join("\n");
  assert.doesNotMatch(sources, /codex-review|\.github\/codex|codex-action|dependabot-sop/i);
});

test("package manifests do not request a human code owner", () => {
  const codeowners = fs.readFileSync(path.join(__dirname, "..", "CODEOWNERS"), "utf8");
  assert.match(codeowners, /^\/package\.json\s*$/m);
  assert.match(codeowners, /^\/package-lock\.json\s*$/m);
});
