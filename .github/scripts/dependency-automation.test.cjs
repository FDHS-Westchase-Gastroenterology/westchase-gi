"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {
  BLOCKED_LABEL,
  MAIN_WAIT_MS,
  PR_CHECK_WORKFLOWS,
  PRODUCTION_REQUIRED_CHECKS,
  REQUEST_TIMEOUT_MS,
  VERIFY_WAIT_MS,
  classifyDependabot,
  evaluateGate,
  mergeNextDependabot,
  verifyProduction,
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

const ACTIONS = { id: 15368 };
const passingChecks = (names) =>
  names.map((name) => ({ name, status: "completed", conclusion: "success", app: ACTIONS }));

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
function fakeGitHub({ pulls = [], mainChecks, onSleep = () => {}, mergeError } = {}) {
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
        updateBranch: record("updateBranch"),
        merge: record("merge", ({ pull_number: number, sha }) => {
          if (mergeError?.number === number) throw mergeError;
          assert.equal(sha, find(number).head.sha);
          find(number).state = "closed";
          world.mainSha = `merged-${number}`;
          for (const pull of pulls) {
            pull.behind = true;
            pull.mergeable_state = "behind";
          }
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

// Dependabot replaces its branch with one new signed commit on current main.
function dependabotRebases(world, pull) {
  const sha = `${pull.head.sha}-rebased`;
  Object.assign(pull, {
    head: { ...pull.head, sha },
    commits: [signedCommit(sha)],
    behind: false,
    mergeable: true,
    mergeable_state: "blocked",
  });
  world.checks[sha] = [];
  world.statuses[sha] = [];
  return sha;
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
        if (result) checks.push({ name: required, app: ACTIONS, ...result });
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
    { name: "quality", status: "queued", started_at: null, app: ACTIONS },
  ];
  assert.deepEqual(evaluateGate(checks, passingStatuses()).missing, ["quality=pending"]);

  const newest = [
    ...passingChecks(HEAD_CHECKS).map((check) => ({ ...check, completed_at: "2026-01-01" })),
    { ...passingChecks(["quality"])[0], conclusion: "failure", completed_at: "2026-01-02" },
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

test("a required check counts only when GitHub Actions ran it", async (t) => {
  for (const name of HEAD_CHECKS) {
    const others = passingChecks(HEAD_CHECKS.filter((check) => check !== name));
    const posted = { context: name, state: "success" };
    const forged = {
      "posted status, no check": [others, [...passingStatuses(), posted]],
      "posted status beside a passing check": [
        passingChecks(HEAD_CHECKS),
        [...passingStatuses(), posted],
      ],
      "check from another app": [
        [...others, { ...passingChecks([name])[0], app: { id: 8329 } }],
        passingStatuses(),
      ],
      "check with no app": [
        [...others, { ...passingChecks([name])[0], app: null }],
        passingStatuses(),
      ],
    };
    for (const [kind, [checks, statuses]] of Object.entries(forged)) {
      await t.test(`${name}: ${kind}`, async () => {
        assert.equal(evaluateGate(checks, statuses).passed, false);
        const world = fakeGitHub({ pulls: [update(1, { checks, statuses })] });
        await world.run();
        assert.deepEqual(world.named("merge"), []);
      });
    }
  }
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

test("a head GitHub withholds is left alone and does not hold a green sibling", async (t) => {
  for (const state of ["blocked", "behind", "draft", "unknown", "a state added later"]) {
    await t.test(state, async () => {
      const withheld = update(1, { mergeable_state: state });
      const world = fakeGitHub({ pulls: [withheld, update(2)] });
      await world.run();
      assert.deepEqual(world.named("status"), [], "no result is posted to unblock it");
      assert.deepEqual(
        world.named("merge").map((call) => call.pull_number),
        [2],
      );
      assert.ok(world.messages.some((message) => message.includes(`PR #1 (${state})`)));
    });
  }
  for (const state of ["clean", "has_hooks", "unstable"]) {
    await t.test(state, async () => {
      const world = fakeGitHub({ pulls: [update(1, { mergeable_state: state })] });
      await world.run();
      assert.equal(world.named("merge").length, 1);
    });
  }
});

test("a blocked head merges on a later run, once GitHub itself unblocks it", async () => {
  const pull = update(1, { mergeable_state: "blocked" });
  const world = fakeGitHub({ pulls: [pull] });
  await world.run();
  assert.deepEqual(world.named("merge"), []);
  pull.mergeable_state = "clean";
  await world.run();
  assert.equal(world.named("merge").length, 1);
  assert.deepEqual(world.named("status"), []);
});

test("the only status the controller can post is its own failure", () => {
  const source = fs.readFileSync(path.join(__dirname, "dependency-automation.cjs"), "utf8");
  const posts = source.split("createCommitStatus(").slice(1);
  assert.equal(posts.length, 1);
  assert.match(posts[0].slice(0, 300), /state: "failure",\s+context: STATUS_CONTEXT,/);
  assert.match(source, /^const STATUS_CONTEXT = "Dependabot Auto-Merge";$/m);
  assert.doesNotMatch(source, /checks\.(?:create|update)|statuses\/|check-runs/);
});

test("a head that moves after verification is not merged", async () => {
  const pull = update(1, { mergeable: null, mergeable_state: "unknown" });
  const world = fakeGitHub({
    pulls: [pull],
    onSleep: (state) => {
      dependabotRebases(state, pull);
      pull.mergeable_state = "clean";
    },
  });
  await world.run();
  assert.deepEqual(world.named("merge"), []);
  assert.deepEqual(pull.labels, []);
});

test("mergeability GitHub is still computing is waited for briefly", async () => {
  const pull = update(1, { mergeable: null, mergeable_state: "unknown" });
  const resolves = fakeGitHub({
    pulls: [pull],
    onSleep: () => Object.assign(pull, { mergeable: true, mergeable_state: "clean" }),
  });
  await resolves.run();
  assert.equal(resolves.named("merge").length, 1);

  const stuck = fakeGitHub({
    pulls: [update(1, { mergeable: null, mergeable_state: "unknown" })],
  });
  await stuck.run();
  assert.deepEqual(stuck.named("merge"), []);
  assert.ok(stuck.elapsed <= 10_000, "the wait is bounded");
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

test("an update behind main is reported, not refreshed, and does not hold the queue", async (t) => {
  const waiting = {
    behind: { behind: true },
    conflicting: { mergeable_state: "dirty", mergeable: false },
    "refreshed by the previous controller": {
      sha: "merge",
      commits: [signedCommit("bump"), signedCommit("merge", "github-actions[bot]")],
      behind: true,
      checks: [],
    },
  };
  for (const [name, overrides] of Object.entries(waiting)) {
    await t.test(name, async () => {
      const pull = update(1, overrides);
      const world = fakeGitHub({ pulls: [pull, update(2)] });
      await world.run();
      assert.deepEqual(world.named("updateBranch"), []);
      assert.deepEqual(world.dispatched(), [...POST_MERGE, `${CONTROLLER_FILE}@main`]);
      assert.deepEqual(pull.labels, []);
      assert.equal(pull.state, "open");
      assert.ok(world.messages.some((message) => /PR #1 .*@dependabot rebase/.test(message)));
      assert.deepEqual(
        world.named("merge").map((call) => call.pull_number),
        [2],
      );
    });
  }
});

test("a rebased update waits for its own checks, then merges at the new head", async () => {
  const pull = update(1, { behind: true });
  const world = fakeGitHub({ pulls: [pull] });
  const sha = dependabotRebases(world, pull);
  await world.run();
  assert.deepEqual(world.named("merge"), [], "the old head's results do not carry over");
  assert.deepEqual(world.dispatched(), []);

  reportSuccess(world, sha);
  pull.mergeable_state = "clean";
  await world.run();
  assert.deepEqual(
    world.named("merge").map((call) => call.sha),
    [sha],
  );
});

test("missing checks on Dependabot's own head are not dispatched or waited for", async () => {
  const world = fakeGitHub({ pulls: [update(1, { checks: [] })] });
  await world.run();
  assert.deepEqual(world.dispatched(), []);
  assert.equal(world.elapsed, 0);
});

test("a main that moves during the wait stops the merge", async () => {
  const world = fakeGitHub({
    pulls: [update(1)],
    mainChecks: [],
    onSleep: (state) => {
      reportSuccess(state, "main-1", PRODUCTION_REQUIRED_CHECKS);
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
          { name, status: "completed", conclusion, app: ACTIONS },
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

  // Main verifies, and Dependabot rebases the sibling, whose own checks pass.
  reportSuccess(world, "merged-1", PRODUCTION_REQUIRED_CHECKS);
  const rebased = dependabotRebases(world, pulls[1]);
  reportSuccess(world, rebased);
  pulls[1].mergeable_state = "clean";
  await world.run();
  assert.deepEqual(
    world.named("merge").map((call) => call.sha),
    ["head-1", rebased],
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

// --- Production verification ------------------------------------------------

const ORIGIN = "https://westchasegi.com";
const REPO_ROOT = path.join(__dirname, "..", "..");
const SECURITY_HEADERS = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
};
const html = (lang, heading) =>
  `<!DOCTYPE html><html lang="${lang}" dir="ltr"><body><button lang="es">Español</button><h1 class="h1">${heading}</h1></body></html>`;
const LIVE_SITE = {
  "/en": { body: html("en", "Digestive health, in caring hands") },
  "/api/health": {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: '{"status":"ok"}',
  },
  "/admin/login": {
    headers: { "cache-control": "private, no-cache, no-store, must-revalidate, max-age=0" },
    body: null,
  },
  "/es/contact": { body: html("es", "Contáctenos") },
};

// Runs the verifier against an in-memory GitHub and site. `routes` overrides parts
// Of a route's response; its `onRequest` gets the request number and may throw.
// A `null` header is removed. Nothing here can reach the network.
async function runVerifier(
  t,
  {
    routes = {},
    deployment = "success",
    vercel = "success",
    expectedSha = "main-1",
    fetchMs = 0,
  } = {},
) {
  const requests = [];
  const summary = [];
  let elapsed = 0;
  const originalSha = process.env.EXPECTED_SHA;
  process.env.EXPECTED_SHA = expectedSha;
  t.after(() => {
    if (originalSha === undefined) delete process.env.EXPECTED_SHA;
    else process.env.EXPECTED_SHA = originalSha;
  });
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(url.startsWith(`${ORIGIN}/`), `${url} is not canonical HTTPS`);
    const route = url.slice(ORIGIN.length);
    requests.push({ route, ...init });
    if (route === "/en") elapsed += fetchMs;
    const { onRequest, ...override } = routes[route] || {};
    onRequest?.(requests.filter((request) => request.route === route).length);
    const page = {
      status: 200,
      ...LIVE_SITE[route],
      ...override,
      headers: {
        "content-type": "text/html; charset=utf-8",
        ...SECURITY_HEADERS,
        ...LIVE_SITE[route].headers,
        ...override.headers,
      },
    };
    const headers = Object.entries(page.headers).filter(([, value]) => value !== null);
    const response = new Response(page.body, { status: page.status, headers });
    Object.defineProperty(response, "url", { value: page.url || url });
    return response;
  });

  const core = {
    summary: {
      addHeading: (text) => (summary.push(text), core.summary),
      addTable: (rows) => (summary.push(...rows), core.summary),
      write: async () => summary.push("written"),
    },
  };
  let error = null;
  try {
    await verifyProduction({
      github: {
        rest: {
          repos: {
            getBranch: async () => ({ data: { commit: { sha: "main-1" } } }),
            listDeployments: async ({ sha, environment }) => ({
              data:
                sha === "main-1" && environment === "Production" && deployment ? [{ id: 7 }] : [],
            }),
            listDeploymentStatuses: async () => ({ data: [{ state: deployment }] }),
            getCombinedStatusForRef: async () => ({
              data: { statuses: [{ context: "Vercel", state: vercel }] },
            }),
          },
        },
      },
      context: { repo: { owner: "owner", repo: "repo" } },
      core,
      clock: {
        now: () => elapsed,
        sleep: async (ms) => {
          elapsed += ms;
        },
      },
    });
  } catch (caught) {
    error = caught;
  }
  fetchMock.mock.restore();
  return { error, requests, summary, elapsed };
}

test("production verifies when every route meets its contract", async (t) => {
  const { error, requests, summary } = await runVerifier(t);
  assert.equal(error, null);
  assert.deepEqual(
    requests.map(({ method, route }) => `${method} ${route}`),
    ["GET /en", "GET /api/health", "HEAD /admin/login", "GET /es/contact"],
  );
  for (const request of requests) {
    assert.equal(request.redirect, "manual");
    assert.ok(request.signal instanceof AbortSignal);
  }
  assert.equal(summary[0], "Production verified");
  assert.equal(summary.at(-1), "written");
  assert.deepEqual(
    summary.slice(-5, -1).map(([url]) => url),
    Object.keys(LIVE_SITE).map((route) => `${ORIGIN}${route}`),
  );
});

test("equivalent header spellings still verify", async (t) => {
  const { error } = await runVerifier(t, {
    routes: {
      "/api/health": {
        headers: {
          "x-content-type-options": "nosniff, nosniff",
          "x-frame-options": "deny",
          "strict-transport-security": "includeSubDomains;max-age=63072001",
          "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
        },
      },
    },
  });
  assert.equal(error, null);
});

test("a wrong commit or an unsuccessful deployment never reaches the site", async (t) => {
  const cases = [
    ["commit", { expectedSha: "other" }, /expected other, but main is main-1/],
    ["failed", { deployment: "failure" }, /deployment ended in failure/],
    ["errored", { deployment: "error" }, /deployment ended in error/],
    ["pending", { deployment: "pending" }, /\(deployment pending\)/],
    ["absent", { deployment: null }, /\(deployment pending\)/],
    ["status", { vercel: "failure" }, /\(Vercel status failure\)/],
  ];
  for (const [name, options, expected] of cases) {
    await t.test(name, async (sub) => {
      const { error, requests, summary } = await runVerifier(sub, options);
      assert.match(error.message, expected);
      assert.deepEqual(requests, []);
      assert.deepEqual(summary, []);
    });
  }
});

test("each broken contract fails with its route and condition, and no summary", async (t) => {
  const secret = "private-response-detail";
  const cases = [
    ["/en", { body: html("en", secret) }, "English homepage heading missing"],
    ["/en", { status: 500, body: secret }, "HTTP 500"],
    ["/api/health", { status: 503, body: secret }, "HTTP 503"],
    ["/api/health", { status: 204, body: null }, "HTTP 204"],
    ["/api/health", { body: `{"status":"ok" ${secret}` }, "malformed JSON"],
    ["/api/health", { body: `{"status":"${secret}"}` }, "health status is not ok"],
    ["/api/health", { body: "null" }, "health status is not ok"],
    ["/api/health", { headers: { "content-type": "text/html" } }, "response is not JSON"],
    ["/admin/login", { status: 404 }, "HTTP 404"],
    [
      "/admin/login",
      { status: 307, headers: { location: `/admin?token=${secret}` } },
      "unexpected redirect (HTTP 307)",
    ],
    [
      "/admin/login",
      { headers: { "cache-control": null, "set-cookie": secret } },
      "Cache-Control lacks private and no-store",
    ],
    ["/admin/login", { headers: { "cache-control": "no-store" } }, "Cache-Control lacks private"],
    [
      "/admin/login",
      { headers: { "cache-control": "private, no-cache" } },
      "Cache-Control lacks no-store",
    ],
    ["/es/contact", { body: html("en", "Contact Us") }, "document language is not Spanish"],
    ["/es/contact", { body: html("en", "Contáctenos") }, "document language is not Spanish"],
    ["/es/contact", { body: html("es", "Contact Us") }, "Spanish contact heading missing"],
    [
      "/es/contact",
      { status: 308, headers: { location: "/en/contact" } },
      "unexpected redirect (HTTP 308)",
    ],
    ["/es/contact", { url: `${ORIGIN}/en/contact` }, "unexpected destination"],
    ["/es/contact", { url: "http://westchasegi.com/es/contact" }, "unexpected destination"],
  ];
  const badHeaders = [
    ["strict-transport-security", null, "missing or weak Strict-Transport-Security"],
    [
      "strict-transport-security",
      "max-age=0; includeSubDomains",
      "missing or weak Strict-Transport-Security",
    ],
    ["strict-transport-security", "max-age=63072000", "missing or weak Strict-Transport-Security"],
    ["x-content-type-options", null, "X-Content-Type-Options is not nosniff"],
    ["x-content-type-options", "sniff", "X-Content-Type-Options is not nosniff"],
    ["x-frame-options", null, "X-Frame-Options is not DENY"],
    ["x-frame-options", "SAMEORIGIN", "X-Frame-Options is not DENY"],
    ["content-security-policy", null, "Content-Security-Policy does not refuse framing"],
    [
      "content-security-policy",
      "frame-ancestors 'self'",
      "Content-Security-Policy does not refuse framing",
    ],
  ];
  for (const route of Object.keys(LIVE_SITE)) {
    for (const [name, value, reason] of badHeaders) {
      cases.push([route, { headers: { [name]: value } }, reason]);
    }
  }
  for (const [route, override, reason] of cases) {
    await t.test(`${route}: ${reason}`, async (sub) => {
      const { error, requests, summary } = await runVerifier(sub, {
        routes: { [route]: override },
      });
      assert.equal(
        error?.message,
        `Production did not become verifiably healthy for main-1 (${route}: ${reason})`,
      );
      assert.equal(requests.filter((request) => request.route === route).length, 20);
      assert.deepEqual(summary, []);
    });
  }
});

test("network errors and timeouts are retried, then reported without their detail", async (t) => {
  const failures = {
    "network error": () => {
      throw new TypeError("private-response-detail");
    },
    "timed out": () => {
      throw new DOMException("private-response-detail", "TimeoutError");
    },
  };
  for (const [reason, fail] of Object.entries(failures)) {
    await t.test(`${reason}: recovers`, async (sub) => {
      const { error, elapsed, summary } = await runVerifier(sub, {
        routes: { "/api/health": { onRequest: (count) => count < 3 && fail() } },
      });
      assert.equal(error, null);
      assert.equal(elapsed, 60_000);
      assert.equal(summary.at(-1), "written");
    });
    await t.test(`${reason}: exhausts`, async (sub) => {
      const { error, requests, summary } = await runVerifier(sub, {
        routes: { "/api/health": { onRequest: fail } },
      });
      assert.equal(
        error.message,
        `Production did not become verifiably healthy for main-1 (/api/health: ${reason})`,
      );
      assert.equal(requests.filter(({ route }) => route === "/api/health").length, 20);
      assert.deepEqual(summary, []);
    });
  }
});

test("slow production attempts stop inside the workflow timeout", async (t) => {
  const { error, elapsed, summary } = await runVerifier(t, {
    fetchMs: REQUEST_TIMEOUT_MS,
    routes: { "/en": { status: 504 } },
  });
  assert.match(error.message, /\/en: HTTP 504/);
  assert.deepEqual(summary, []);
  const workflow = fs.readFileSync(path.join(WORKFLOW_DIR, "production-verification.yml"), "utf8");
  const jobMs = Number(workflow.match(/timeout-minutes: (\d+)/)[1]) * 60_000;
  assert.ok(elapsed <= VERIFY_WAIT_MS + REQUEST_TIMEOUT_MS);
  // Two minutes for checkout and the GitHub reads.
  assert.ok(VERIFY_WAIT_MS + REQUEST_TIMEOUT_MS + 120_000 <= jobMs);
});

test("the verifier's fixtures match what the application source sends", () => {
  const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
  const config = read("next.config.ts").toLowerCase();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.ok(config.includes(`{ key: "${name}", value: "${value.toLowerCase()}" }`), name);
  }
  const dictionaries = "src/lib/patient-site/localization/dictionaries";
  assert.match(read(`${dictionaries}/en.ts`), /heroTitle: "Digestive health, in caring hands"/);
  assert.match(read(`${dictionaries}/es.ts`), /^ {2}contact: \{\n {4}title: "Contáctenos"/m);
  assert.match(read(`${dictionaries}/en.ts`), /^ {2}contact: \{\n {4}title: "Contact Us"/m);
  assert.match(read("src/app/api/health/route.ts"), /\{ status: "ok" \}/);
  assert.ok(read("src/proxy.ts").includes(LIVE_SITE["/admin/login"].headers["cache-control"]));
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
  const runs = (github, vars = { DEPENDABOT_AUTO_MERGE: "on" }) =>
    vm.runInNewContext(expression.replaceAll("\n", " "), {
      github: { repository: REPOSITORY, ...github },
      vars,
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

  // Off by default: no event starts the queue until a person turns it on.
  const success = { conclusion: "success", head_repository: { full_name: REPOSITORY } };
  for (const vars of [{}, { DEPENDABOT_AUTO_MERGE: "" }, { DEPENDABOT_AUTO_MERGE: "off" }]) {
    assert.equal(runs({ event_name: "schedule", event: {} }, vars), false);
    assert.equal(runs({ event_name: "workflow_dispatch", event: {} }, vars), false);
    assert.equal(
      runs({ event_name: "workflow_run", event: { workflow_run: success } }, vars),
      false,
    );
  }
});

test("a skipped run cannot displace a queued one, and the wait fits the job timeout", () => {
  assert.doesNotMatch(controller, /^concurrency:/m);
  assert.match(
    controller,
    /^ {4}concurrency:\n {6}group: dependabot-auto-merge\n {6}cancel-in-progress: false$/m,
  );
  const minutes = Number(controller.match(/timeout-minutes: (\d+)/)[1]);
  assert.ok(minutes * 60_000 >= MAIN_WAIT_MS + 5 * 60_000);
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

// --- Shared Preview database lock --------------------------------------------

const integrationWorkflow = workflows[PR_CHECK_WORKFLOWS["supabase-integration"]];
const integrationJobs = Object.fromEntries(
  integrationWorkflow
    .slice(integrationWorkflow.indexOf("\njobs:\n") + "\njobs:\n".length)
    .split(/^(?= {2}[\w-]+:$)/m)
    .map((source) => [source.match(/^ {2}([\w-]+):$/m)[1], source]),
);
const DATABASE_LOCK =
  /^ {4}concurrency:\n {6}group: supabase-database-\$\{\{ needs\.database\.outputs\.branch \}\}\n {6}cancel-in-progress: false$/m;

// The shell of one named step, as GitHub would run it.
function stepScript(job, name) {
  const step = integrationJobs[job].split(/^(?= {6}- )/m).find((part) => part.includes(name));
  return step.match(/^ {8}run: \|\n((?:(?: {10}.*)?\n)+)/m)[1].replaceAll(/^ {10}/gm, "");
}

// Runs a step with `gh` and `supabase` replaced by stubs that print fixed text.
function runStep(t, script, { stubs = {}, env = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "integration-step-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, output] of Object.entries(stubs)) {
    fs.writeFileSync(path.join(dir, `${name}.out`), output);
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\ncat "${dir}/${name}.out"\n`, {
      mode: 0o755,
    });
  }
  const files = { GITHUB_ENV: path.join(dir, "env"), GITHUB_OUTPUT: path.join(dir, "output") };
  const result = spawnSync("bash", ["-e", "-c", script], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, ...files, ...env },
  });
  const written = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
  return {
    status: result.status,
    log: result.stdout + result.stderr,
    env: written(files.GITHUB_ENV),
    output: written(files.GITHUB_OUTPUT),
  };
}

const PARENT_REF = "p".repeat(20);
const BRANCH_REF = "b".repeat(20);
const branchEnv = (ref) =>
  [
    `SUPABASE_URL="https://${ref}.supabase.co"`,
    'SUPABASE_ANON_KEY="public-key"',
    'SUPABASE_SERVICE_ROLE_KEY="service-secret"',
    'POSTGRES_URL="postgres://pooled-secret"',
    'POSTGRES_URL_NON_POOLING="postgres://direct-secret"',
    "",
  ].join("\n");
const loadEnv = {
  SUPABASE_ACCESS_TOKEN: "token",
  SUPABASE_PARENT_PROJECT_REF: PARENT_REF,
  DB_BRANCH: "portal/example",
};

test("readiness polling finishes before the shared database lock is requested", () => {
  const { database, readiness, integration } = integrationJobs;
  assert.deepEqual(Object.keys(integrationJobs), ["database", "readiness", "integration"]);
  assert.match(readiness, /^ {4}needs: database$/m);
  assert.match(integration, /^ {4}needs: \[database, readiness\]$/m);
  for (const marker of ["Supabase Preview", "/api/preview-environment", "sleep 10"]) {
    assert.ok(readiness.includes(marker), marker);
  }
  for (const marker of ['"Supabase Preview"', "/api/preview-environment", "sleep "]) {
    assert.ok(!integration.includes(marker), marker);
  }
  assert.doesNotMatch(database + readiness, /^ {4}concurrency:/m);
  assert.doesNotMatch(database + readiness, /scripts\/|npm run/);
  assert.equal(integrationWorkflow.split("group: supabase-database-").length, 2);
  assert.match(integration, DATABASE_LOCK);
});

test("the integration check keeps its name and reports on every ready pull request", (t) => {
  const { readiness, integration } = integrationJobs;
  assert.match(integration, /^ {4}name: supabase-integration$/m);
  const condition = (job) => job.match(/^ {4}if: \$\{\{ (.+) \}\}$/m)[1];
  const runs = (job, eventName, draft, cancelled = false) =>
    vm.runInNewContext(condition(job), {
      cancelled: () => cancelled,
      github: { event_name: eventName, event: { pull_request: { draft } } },
    });
  for (const job of [readiness, integration]) {
    assert.equal(runs(job, "pull_request", true), false);
    assert.equal(runs(job, "pull_request", false), true);
    assert.equal(runs(job, "workflow_dispatch"), true);
  }
  // Without a status function GitHub skips a job whose dependency failed.
  assert.match(condition(integration), /^!cancelled\(\) && /);

  assert.match(integration, /^ {4}steps:\n {6}- name: Require a resolved database/m);
  const script = stepScript("integration", "Require a resolved database");
  const status = (DATABASE_RESULT, READINESS_RESULT) =>
    runStep(t, script, { env: { DATABASE_RESULT, READINESS_RESULT } }).status;
  assert.equal(status("success", "success"), 0);
  assert.equal(status("success", "failure"), 1);
  assert.equal(status("success", "cancelled"), 1);
  assert.equal(status("failure", "skipped"), 1);
});

test("job outputs carry identifiers, never credentials", (t) => {
  const outputs = Object.values(integrationJobs).flatMap((job) =>
    [...(job.match(/^ {4}outputs:\n((?: {6}.+\n)+)/m)?.[1] ?? "").matchAll(/^ {6}(.+)$/gm)].map(
      ([, line]) => line,
    ),
  );
  assert.deepEqual(outputs, [
    "branch: ${{ steps.owner.outputs.branch }}",
    "role: ${{ steps.owner.outputs.role }}",
    "branch_ref: ${{ steps.branch.outputs.branch_ref }}",
    "preview_conclusion: ${{ steps.preview.outputs.conclusion }}",
  ]);

  const script = stepScript("readiness", "Resolve the Preview Branch project reference");
  const resolve = (text) => runStep(t, script, { stubs: { supabase: text }, env: loadEnv });
  const resolved = resolve(branchEnv(BRANCH_REF));
  assert.equal(resolved.status, 0, resolved.log);
  assert.equal(resolved.output, `branch_ref=${BRANCH_REF}\n`);
  assert.equal(resolved.env, "");
  assert.doesNotMatch(resolved.log, /secret/);
  for (const text of [branchEnv(PARENT_REF), branchEnv("short"), ""]) {
    const refused = resolve(text);
    assert.notEqual(refused.status, 0);
    assert.equal(refused.output, "");
  }
});

test("the locked job loads only the Preview Branch that readiness checked", (t) => {
  const script = stepScript("integration", "Load the matching Preview Branch credentials");
  const load = (ref, READY_BRANCH_REF) =>
    runStep(t, script, {
      stubs: { supabase: branchEnv(ref) },
      env: { ...loadEnv, READY_BRANCH_REF },
    });
  const loaded = load(BRANCH_REF, BRANCH_REF);
  assert.equal(loaded.status, 0, loaded.log);
  assert.match(loaded.env, new RegExp(`^SUPABASE_BRANCH_PROJECT_REF=${BRANCH_REF}$`, "m"));
  for (const line of loaded.log.split("\n").filter((text) => text.includes("secret"))) {
    assert.match(line, /^::add-mask::/);
  }
  for (const [ref, ready] of [
    ["c".repeat(20), BRANCH_REF],
    [BRANCH_REF, ""],
    [PARENT_REF, PARENT_REF],
    ["short", "short"],
  ]) {
    const refused = load(ref, ready);
    assert.equal(refused.status, 1, `${ref} against ${ready}`);
    assert.equal(refused.env, "");
  }
});

test("a superseded commit is refused before the first database write", (t) => {
  const { integration } = integrationJobs;
  const order = [
    "Load the matching Preview Branch credentials",
    "scripts/verify-migration-lineage.mjs",
    "Confirm this commit is still the pull request head",
    "scripts/seed-portal.mjs --target branch",
    "scripts/verify-schema.mjs --target branch",
    "npm run test:db",
    "npm run db:parity",
  ].map((marker) => integration.indexOf(marker));
  assert.ok(!order.includes(-1));
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );

  const script = stepScript("integration", "Confirm this commit is still the pull request head");
  const status = (gh) =>
    runStep(t, script, {
      stubs: { gh },
      env: { REPOSITORY, PR_NUMBER: "7", HEAD_SHA: "head-7" },
    }).status;
  assert.equal(status("head-7\n"), 0);
  assert.equal(status("head-8\n"), 1);
  assert.equal(status(""), 1);
});

test("React Doctor stays advisory and runs the version package-lock.json pins", () => {
  const read = (...file) => fs.readFileSync(path.join(__dirname, "..", ...file), "utf8");
  const workflow = read("workflows", "react-doctor.yml");
  assert.match(workflow, /^ {10}blocking: none$/m);
  assert.match(workflow, /^ {10}version: \$\{\{ steps\.locked\.outputs\.version \}\}$/m);
  assert.match(workflow, /jq -er '\.packages\["node_modules\/react-doctor"\]\.version'/);
  const lock = JSON.parse(read("..", "package-lock.json"));
  assert.match(lock.packages["node_modules/react-doctor"].version, /^\d+\.\d+\.\d+$/);
  assert.doesNotMatch(read("..", "scripts", "gates.mjs"), /react-doctor@/);
});

test("weekly updates arrive as two minor/patch groups, with only React majors grouped", () => {
  const config = fs.readFileSync(path.join(__dirname, "..", "dependabot.yml"), "utf8");
  assert.match(config, /^ {4}schedule:\n {6}interval: weekly$/m);
  assert.match(config, /^ {4}open-pull-requests-limit: 4$/m);

  const [, section] = config.match(/^ {4}groups:\n((?: {6}.+\n)+)/m);
  const groups = Object.fromEntries(
    section
      .split(/^ {6}(?=\S)/m)
      .filter(Boolean)
      .map((block) => {
        const [, name, body] = block.match(/^(\S+):\n([^]+)$/);
        const list = (key) =>
          body
            .match(new RegExp(`^ {8}${key}:\\n((?: {10}- .+\\n)+)`, "m"))[1]
            .trim()
            .split("\n")
            .map((line) => line.trim().slice(2).replaceAll('"', ""));
        return [
          name,
          {
            appliesTo: body.match(/^ {8}applies-to: (.+)$/m)?.[1],
            dependencyType: body.match(/^ {8}dependency-type: (.+)$/m)?.[1],
            patterns: list("patterns"),
            updateTypes: list("update-types"),
          },
        ];
      }),
  );
  const minorPatch = (dependencyType) => ({
    appliesTo: "version-updates",
    dependencyType,
    patterns: ["*"],
    updateTypes: ["minor", "patch"],
  });
  // A major outside react-major, such as next, matches no group and gets its own PR.
  assert.deepEqual(groups, {
    "runtime-minor-patch": minorPatch("production"),
    "development-minor-patch": minorPatch("development"),
    "react-major": {
      appliesTo: "version-updates",
      dependencyType: undefined,
      patterns: ["react", "react-dom"],
      updateTypes: ["major"],
    },
  });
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
