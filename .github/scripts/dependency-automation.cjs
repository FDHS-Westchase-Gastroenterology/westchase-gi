"use strict";

const STATUS_CONTEXT = "Dependabot Auto-Merge";
const BLOCKED_LABEL = "dependencies:blocked";
// Every label under this prefix belongs to the controller, including the ones
// Retired with the Codex review, so stale ones are cleared from open updates.
const LABEL_PREFIX = "dependencies:";
const BRANCH_PREFIX = "dependabot/npm_and_yarn/";
const ALLOWED_CHANGED_FILES = new Set(["package.json", "package-lock.json"]);
// The deterministic Actions gates every pull request must clear, with the
// Workflow that reports each one. The controller verifies these on the exact
// Head, dispatches them after a refresh, and re-attests them as commit
// Statuses, so all three uses read this one list.
const PR_CHECK_WORKFLOWS = {
  quality: "ci.yml",
  "react-doctor": "react-doctor.yml",
  "supabase-integration": "supabase-dependency-integration.yml",
};
const PR_REQUIRED_CHECKS = Object.keys(PR_CHECK_WORKFLOWS);
const PRODUCTION_REQUIRED_CHECKS = ["quality", "react-doctor", "production"];
// Supabase's preview-branch check only reports on pull requests that change
// The database, so it is required where present rather than always required.
const CONDITIONAL_SIGNALS = ["Supabase Preview"];
// GitHub returns these when it declines one specific merge or branch update: an
// Unmet required check, a moved head, a conflict. They are verdicts about that
// Pull request, never controller faults, so they must not abort the queue.
const REJECTION_STATUSES = new Set([405, 409, 422]);
// Checks started with GITHUB_TOKEN emit no workflow_run event when they finish,
// So the run that starts them also waits for them. The job timeout in
// Dependabot-automerge.yml must stay above the sum of these two budgets.
const MAIN_WAIT_MS = 12 * 60_000;
const HEAD_WAIT_MS = 20 * 60_000;
const POLL_MS = 30_000;

const systemClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

function sanitizeText(value, maxLength = 1200) {
  const clean = String(value || "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .trim();
  return clean.length <= maxLength ? clean : `${clean.slice(0, maxLength - 1)}…`;
}

function filesArePackageOnly(files) {
  return files.length > 0 && files.every((filename) => ALLOWED_CHANGED_FILES.has(filename));
}

function commitsAreAutomationSigned(commits) {
  return (
    commits.length > 0 &&
    commits[0].author?.login === "dependabot[bot]" &&
    commits.every(
      (commit) =>
        ["dependabot[bot]", "github-actions[bot]"].includes(commit.author?.login) &&
        commit.commit.verification?.verified === true,
    )
  );
}

function dependencyNames(commitMessage) {
  const [, metadata = ""] = String(commitMessage || "").split(/^updated-dependencies:$/m);
  return [...metadata.matchAll(/^- dependency-name: "?([^"\n]+)"?$/gm)].map(([, name]) => name);
}

// The whole admission policy. It reads only GitHub's API, and it runs again on
// Every pass, so no decision outlives the head it was made for.
function classifyDependabot({ pull, files, commits, repository }) {
  const reasons = [];
  if (pull.user?.login !== "dependabot[bot]") {
    reasons.push("author is not dependabot[bot]");
  }
  if (pull.base?.ref !== "main") {
    reasons.push("update does not target main");
  }
  if (pull.head?.repo?.full_name !== repository) {
    reasons.push("branch is not in this repository");
  }
  if (!pull.head?.ref?.startsWith(BRANCH_PREFIX)) {
    reasons.push("package ecosystem is not npm");
  }
  if (!filesArePackageOnly(files)) {
    reasons.push("changes files other than root package manifests");
  }
  if (!commitsAreAutomationSigned(commits)) {
    reasons.push("has a commit not signed by automation");
  }
  if (!commits.some((commit) => commit.sha === pull.head?.sha)) {
    reasons.push("commit list does not contain the exact head");
  }
  if (dependencyNames(commits[0]?.commit.message).length === 0) {
    reasons.push("Dependabot metadata is missing");
  }
  // Dependabot reports a new npm publisher only in the pull request body, so a
  // Missing body cannot prove there was none.
  if (!pull.body || pull.body.includes("Maintainer changes")) {
    reasons.push("npm maintainer changed or cannot be verified");
  }
  return { eligible: reasons.length === 0, reasons };
}

function latestStatus(statuses, contextName) {
  return statuses
    .filter((status) => status.context === contextName)
    .sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime(),
    )[0];
}

// An unfinished run always wins: a rerun in progress makes the earlier result
// Stale, even before GitHub gives the rerun a start time.
function latestCheck(checkRuns, checkName) {
  const named = checkRuns.filter((check) => check.name === checkName);
  return (
    named.find((check) => check.status !== "completed") ||
    named.sort(
      (a, b) => new Date(b.completed_at || 0).getTime() - new Date(a.completed_at || 0).getTime(),
    )[0]
  );
}

function checkState(check, accepted = ["success"]) {
  if (!check || check.status !== "completed") return "pending";
  return accepted.includes(check.conclusion) ? "success" : "failure";
}

function statusState(status) {
  if (!status || status.state === "pending") return "pending";
  return status.state === "success" ? "success" : "failure";
}

// `passed` is the only state that permits a merge. `failed` separates a final
// Bad result from one that has not arrived, so a wait can stop early.
function evaluateGate(checkRuns, statuses, { production = false } = {}) {
  const requiredChecks = production ? PRODUCTION_REQUIRED_CHECKS : PR_REQUIRED_CHECKS;
  const signals = requiredChecks.map((name) => [name, checkState(latestCheck(checkRuns, name))]);

  signals.push(["Vercel", statusState(latestStatus(statuses, "Vercel"))]);

  const doctor = latestStatus(statuses, "React Doctor");
  const doctorReadsClean =
    production ||
    doctor?.description?.startsWith("Skipped") ||
    /\b0 errors?\b/.test(doctor?.description || "");
  const doctorState = statusState(doctor);
  signals.push([
    "React Doctor",
    doctorState === "success" && !doctorReadsClean ? "failure" : doctorState,
  ]);

  // A conditional signal that never reported on this head does not apply. Once
  // It reports, a clean result is required before the merge.
  for (const name of CONDITIONAL_SIGNALS) {
    const check = latestCheck(checkRuns, name);
    const status = latestStatus(statuses, name);
    if (check) {
      signals.push([name, checkState(check, ["success", "skipped", "neutral"])]);
    } else if (status) {
      signals.push([name, statusState(status)]);
    }
  }

  return {
    passed: signals.every(([, state]) => state === "success"),
    failed: signals.some(([, state]) => state === "failure"),
    missing: signals
      .filter(([, state]) => state !== "success")
      .map(([name, state]) => `${name}=${state}`),
    absentChecks: requiredChecks.filter((name) => !latestCheck(checkRuns, name)),
  };
}

async function listAllCheckRuns(github, owner, repo, sha) {
  const checkRuns = [];
  for (let page = 1; ; page += 1) {
    const response = await github.rest.checks.listForRef({
      owner,
      repo,
      ref: sha,
      filter: "latest",
      per_page: 100,
      page,
    });
    const pageRuns = response.data.check_runs || [];
    checkRuns.push(...pageRuns);
    // Automerge itself posts many merge-next runs onto main; a single page can
    // Hide the quality/react-doctor/production gates that pause the queue.
    if (pageRuns.length < 100) break;
  }
  return checkRuns;
}

async function listAllCommitStatuses(github, owner, repo, sha) {
  const statuses = [];
  for (let page = 1; ; page += 1) {
    const response = await github.rest.repos.getCombinedStatusForRef({
      owner,
      repo,
      ref: sha,
      per_page: 100,
      page,
    });
    const pageStatuses = response.data.statuses || [];
    statuses.push(...pageStatuses);
    if (pageStatuses.length < 100) break;
  }
  return statuses;
}

async function commitGate(github, owner, repo, sha, options) {
  const [checkRuns, statuses] = await Promise.all([
    listAllCheckRuns(github, owner, repo, sha),
    listAllCommitStatuses(github, owner, repo, sha),
  ]);

  return evaluateGate(checkRuns, statuses, options);
}

async function waitForGate(readGate, deadline, clock) {
  for (;;) {
    const gate = await readGate();
    if (gate.passed || gate.failed || clock.now() + POLL_MS > deadline) return gate;
    await clock.sleep(POLL_MS);
  }
}

async function setAutomationLabels(github, owner, repo, pull, desired) {
  const current = (pull.labels || [])
    .map(({ name }) => name)
    .filter((name) => name.startsWith(LABEL_PREFIX));
  for (const name of current.filter((label) => !desired.includes(label))) {
    await github.rest.issues.removeLabel({ owner, repo, issue_number: pull.number, name });
  }
  const labels = desired.filter((name) => !current.includes(name));
  if (labels.length) {
    await github.rest.issues.addLabels({ owner, repo, issue_number: pull.number, labels });
  }
}

async function dispatchWithRetry(github, request, clock, attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await github.rest.actions.createWorkflowDispatch(request);
      return;
    } catch (error) {
      if (attempt === attempts) throw error;
      await clock.sleep(attempt * 1000);
    }
  }
}

async function readMainSha(github, owner, repo) {
  const { data: main } = await github.rest.repos.getBranch({ owner, repo, branch: "main" });
  return main.commit.sha;
}

// Reads one update and applies the admission policy to its current head.
// Returns null when the update is closed, a draft, or needs a person.
async function admitCandidate({ github, owner, repo, core }, pullNumber) {
  const { data: pull } = await github.rest.pulls.get({ owner, repo, pull_number: pullNumber });
  if (pull.state !== "open" || pull.draft) {
    core.notice(`PR #${pullNumber} is closed or a draft.`);
    return null;
  }
  const request = { owner, repo, pull_number: pullNumber, per_page: 100 };
  const files = await github.paginate(github.rest.pulls.listFiles, request);
  const commits = await github.paginate(github.rest.pulls.listCommits, request);
  const policy = classifyDependabot({
    pull,
    files: files.map(({ filename }) => filename),
    commits,
    repository: `${owner}/${repo}`,
  });

  await setAutomationLabels(github, owner, repo, pull, policy.eligible ? [] : [BLOCKED_LABEL]);
  if (policy.eligible) return { pull, commits };

  const description = sanitizeText(`Needs human review: ${policy.reasons.join("; ")}`, 140);
  const statuses = await listAllCommitStatuses(github, owner, repo, pull.head.sha);
  if (latestStatus(statuses, STATUS_CONTEXT)?.description !== description) {
    await github.rest.repos.createCommitStatus({
      owner,
      repo,
      sha: pull.head.sha,
      state: "failure",
      context: STATUS_CONTEXT,
      description,
    });
  }
  core.warning(`PR #${pullNumber} needs human review: ${policy.reasons.join("; ")}`);
  return null;
}

// GitHub starts no usable pull_request checks for a head that GITHUB_TOKEN
// Pushed, so the controller dispatches them. They run the branch's own workflow
// Files under those files' unprivileged permissions, never in this job.
async function runExactHeadChecks({ github, owner, repo, clock, deadline }, pull, checkNames) {
  for (const name of checkNames) {
    await dispatchWithRetry(
      github,
      { owner, repo, workflow_id: PR_CHECK_WORKFLOWS[name], ref: pull.head.ref },
      clock,
    );
  }
  return waitForGate(() => commitGate(github, owner, repo, pull.head.sha), deadline, clock);
}

// Merges current main into a behind branch and returns the new head once it is
// Admitted and its checks settle. Returns null when this pass cannot use it.
async function refreshCandidate(run, pull) {
  const { github, owner, repo, core, clock } = run;
  try {
    await github.rest.pulls.updateBranch({
      owner,
      repo,
      pull_number: pull.number,
      expected_head_sha: pull.head.sha,
    });
  } catch (error) {
    if (!isRejection(error)) throw error;
    core.warning(
      `GitHub refused to update PR #${pull.number}: ${sanitizeText(error.message, 300)}`,
    );
    return null;
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { data: current } = await github.rest.pulls.get({
      owner,
      repo,
      pull_number: pull.number,
    });
    if (current.head.sha !== pull.head.sha) {
      const refreshed = await admitCandidate(run, pull.number);
      if (!refreshed) return null;
      const gate = await runExactHeadChecks(run, refreshed.pull, PR_REQUIRED_CHECKS);
      return { ...refreshed, gate };
    }
    await clock.sleep(1000);
  }
  // The next pass finds the refreshed head without checks and starts them.
  core.warning(`GitHub is still refreshing PR #${pull.number}; a later run will continue it.`);
  return null;
}

function isRejection(error) {
  return REJECTION_STATUSES.has(Number(error?.status));
}

// Brings one update to a verified, current head. Returns null to move on.
async function prepareCandidate(run, pullNumber) {
  const { github, owner, repo, core, mainSha } = run;
  let candidate = await admitCandidate(run, pullNumber);
  if (!candidate) return null;
  if (candidate.pull.mergeable_state === "dirty") {
    core.warning(`PR #${pullNumber} conflicts with main and needs a Dependabot rebase.`);
    return null;
  }

  let gate = await commitGate(github, owner, repo, candidate.pull.head.sha);
  // A token-pushed head whose checks never started has nothing else to start
  // Them. Any other head gets its checks from its own pull_request event.
  const head = candidate.commits.find(({ sha }) => sha === candidate.pull.head.sha);
  if (!gate.failed && gate.absentChecks.length && head.author.login === "github-actions[bot]") {
    gate = await runExactHeadChecks(run, candidate.pull, gate.absentChecks);
  }

  if (gate.passed) {
    const comparison = await github.rest.repos.compareCommitsWithBasehead({
      owner,
      repo,
      basehead: `${candidate.pull.head.sha}...${mainSha}`,
    });
    if (comparison.data.ahead_by > 0) {
      candidate = await refreshCandidate(run, candidate.pull);
      if (!candidate) return null;
      ({ gate } = candidate);
    }
  }
  if (!gate.passed) {
    core.notice(`PR #${pullNumber} is waiting on exact-head gates: ${gate.missing.join(", ")}`);
    return null;
  }
  return candidate.pull;
}

async function mergeCandidate({ github, context, core, owner, repo }, verified) {
  const headSha = verified.head.sha;
  const readPull = async () =>
    (await github.rest.pulls.get({ owner, repo, pull_number: verified.number })).data;

  let pull = await readPull();
  if (pull.head.sha === headSha && pull.mergeable_state === "blocked") {
    for (const statusContext of PR_REQUIRED_CHECKS) {
      await github.rest.repos.createCommitStatus({
        owner,
        repo,
        sha: headSha,
        state: "success",
        context: statusContext,
        description: "Exact-head workflow verified by dependency controller",
        target_url: `https://github.com/${owner}/${repo}/actions/runs/${context.runId}`,
      });
    }
    pull = await readPull();
  }
  if (pull.head.sha !== headSha || pull.mergeable !== true) {
    core.notice(`PR #${pull.number} is not mergeable yet (${pull.mergeable_state}).`);
    return null;
  }

  try {
    const { data } = await github.rest.pulls.merge({
      owner,
      repo,
      pull_number: pull.number,
      sha: headSha,
      merge_method: "squash",
      commit_title: `build(deps): merge Dependabot update #${pull.number}`,
      commit_message:
        "Automated after exact-SHA policy, CI, Vercel preview, and branch-protection gates.",
    });
    if (data.merged) return data.sha;
    core.warning(`GitHub did not merge PR #${pull.number}: ${sanitizeText(data.message, 300)}`);
  } catch (error) {
    if (!isRejection(error)) throw error;
    core.warning(`GitHub refused to merge PR #${pull.number}: ${sanitizeText(error.message, 300)}`);
  }
  await setAutomationLabels(github, owner, repo, pull, [BLOCKED_LABEL]);
  return null;
}

// A GITHUB_TOKEN merge starts no push workflows, so the controller dispatches
// Post-merge verification. While other updates are open it also queues one more
// Controller run, which waits for that verification before it does anything.
async function startPostMergeWork({ github, owner, repo, clock }, pull, mergedSha, moreUpdates) {
  const dispatches = [
    { workflow_id: "ci.yml" },
    { workflow_id: "react-doctor.yml" },
    { workflow_id: "production-verification.yml", inputs: { expected_sha: mergedSha } },
    ...(moreUpdates ? [{ workflow_id: "dependabot-automerge.yml" }] : []),
  ];
  const errors = [];
  for (const dispatch of dispatches) {
    try {
      await dispatchWithRetry(github, { owner, repo, ref: "main", ...dispatch }, clock);
    } catch (error) {
      errors.push(`${dispatch.workflow_id}: ${sanitizeText(error.message, 200)}`);
    }
  }

  await github.rest.issues.createComment({
    owner,
    repo,
    issue_number: pull.number,
    body: [
      `Merged exact verified commit \`${pull.head.sha.slice(0, 12)}\` as \`${mergedSha.slice(0, 12)}\`.`,
      "The dependency queue is paused until post-merge CI, React Doctor, Vercel Production, and the live-site smoke all succeed.",
      errors.length ? `Post-merge dispatch warning: ${errors.join("; ")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  });

  if (errors.length) {
    throw new Error(`Post-merge dispatch failed: ${errors.join("; ")}`);
  }
}

async function mergeNextDependabot({ github, context, core, clock = systemClock }) {
  const { owner, repo } = context.repo;
  const pulls = await github.paginate(github.rest.pulls.list, {
    owner,
    repo,
    state: "open",
    base: "main",
    sort: "created",
    direction: "asc",
    per_page: 100,
  });
  const updates = pulls.filter((pull) => pull.user?.login === "dependabot[bot]");
  if (!updates.length) {
    core.notice("No open Dependabot updates.");
    return;
  }

  const mainSha = await readMainSha(github, owner, repo);
  const mainGate = await waitForGate(
    () => commitGate(github, owner, repo, mainSha, { production: true }),
    clock.now() + MAIN_WAIT_MS,
    clock,
  );
  if (!mainGate.passed) {
    core.warning(
      `Dependency queue paused until current main is verified: ${mainGate.missing.join(", ")}`,
    );
    return;
  }

  const deadline = clock.now() + HEAD_WAIT_MS;
  const run = { github, context, core, clock, owner, repo, mainSha, deadline };
  for (const { number } of updates) {
    const pull = await prepareCandidate(run, number);
    if (pull) {
      // Waiting takes minutes. A main that moved meanwhile is not verified.
      if ((await readMainSha(github, owner, repo)) !== mainSha) {
        core.notice("main moved during this run; a later run will verify it first.");
        return;
      }
      const mergedSha = await mergeCandidate(run, pull);
      if (mergedSha) {
        await startPostMergeWork(run, pull, mergedSha, updates.length > 1);
        return;
      }
    }
    if (clock.now() >= deadline) break;
  }
  core.notice("No Dependabot update is ready to merge.");
}

async function productionDeploymentState(github, owner, repo, sha) {
  const deployments = await github.rest.repos.listDeployments({
    owner,
    repo,
    sha,
    environment: "Production",
    per_page: 20,
  });
  if (!deployments.data.length) return { state: "pending" };

  const deployment = deployments.data[0];
  const statuses = await github.rest.repos.listDeploymentStatuses({
    owner,
    repo,
    deployment_id: deployment.id,
    per_page: 100,
  });
  const latest = statuses.data[0];
  return {
    state: latest?.state || "pending",
    environmentUrl: latest?.environment_url || "",
  };
}

async function verifyProduction({ github, context, core }) {
  const { owner, repo } = context.repo;
  const { data: main } = await github.rest.repos.getBranch({
    owner,
    repo,
    branch: "main",
  });
  const expectedSha = process.env.EXPECTED_SHA || main.commit.sha;
  if (main.commit.sha !== expectedSha) {
    throw new Error(
      `Production verification expected ${expectedSha}, but main is ${main.commit.sha}`,
    );
  }

  const attempts = 20;
  let lastState = "pending";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const deployment = await productionDeploymentState(github, owner, repo, expectedSha);
    lastState = deployment.state;
    if (["error", "failure"].includes(deployment.state)) {
      throw new Error(`Vercel Production deployment ended in ${deployment.state}`);
    }

    const statusResponse = await github.rest.repos.getCombinedStatusForRef({
      owner,
      repo,
      ref: expectedSha,
      per_page: 100,
    });
    const vercel = latestStatus(statusResponse.data.statuses, "Vercel");
    if (deployment.state === "success" && vercel?.state === "success") {
      const response = await fetch("https://westchasegi.com/en", {
        redirect: "follow",
        headers: { "user-agent": "westchase-gi-production-verifier/1" },
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.text();
      if (
        response.ok &&
        new URL(response.url).hostname === "westchasegi.com" &&
        body.includes("Digestive health, in caring hands")
      ) {
        await core.summary
          .addHeading("Production verified")
          .addTable([
            [
              { data: "Check", header: true },
              { data: "Result", header: true },
            ],
            ["Commit", expectedSha],
            ["Vercel Production", deployment.state],
            ["Canonical live smoke", `${response.status} ${response.url}`],
          ])
          .write();
        return;
      }
      lastState = `live-smoke-${response.status}`;
    }

    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }

  throw new Error(`Production did not become verifiably healthy for ${expectedSha} (${lastState})`);
}

module.exports = {
  BLOCKED_LABEL,
  HEAD_WAIT_MS,
  MAIN_WAIT_MS,
  PR_CHECK_WORKFLOWS,
  PRODUCTION_REQUIRED_CHECKS,
  classifyDependabot,
  evaluateGate,
  mergeNextDependabot,
  verifyProduction,
};
