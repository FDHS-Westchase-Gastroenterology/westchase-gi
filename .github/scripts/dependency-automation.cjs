"use strict";

const STATUS_CONTEXT = "Dependabot Auto-Merge";
const BLOCKED_LABEL = "dependencies:blocked";
// Every label under this prefix belongs to the controller, including the ones
// Retired with the Codex review, so stale ones are cleared from open updates.
const LABEL_PREFIX = "dependencies:";
const BRANCH_PREFIX = "dependabot/npm_and_yarn/";
const ALLOWED_CHANGED_FILES = new Set(["package.json", "package-lock.json"]);
// The deterministic Actions gates every pull request must clear, with the
// Workflow that reports each one. The controller only ever reads these results:
// It never starts, posts, or restates one on a pull request.
const PR_CHECK_WORKFLOWS = {
  quality: "ci.yml",
  "react-doctor": "react-doctor.yml",
  "supabase-integration": "supabase-dependency-integration.yml",
};
const PR_REQUIRED_CHECKS = Object.keys(PR_CHECK_WORKFLOWS);
// Branch protection pins the required checks to this app. Commit statuses posted
// With GITHUB_TOKEN carry the same app, so protection alone cannot tell a posted
// Status from a check that ran. The gate below can, and accepts only the check.
const GITHUB_ACTIONS_APP_ID = 15368;
const PRODUCTION_REQUIRED_CHECKS = ["quality", "react-doctor", "production"];
// Supabase's preview-branch check only reports on pull requests that change
// The database, so it is required where present rather than always required.
const CONDITIONAL_SIGNALS = ["Supabase Preview"];
// GitHub returns these when it declines one specific merge: an
// Unmet required check, a moved head, a conflict. They are verdicts about that
// Pull request, never controller faults, so they must not abort the queue.
const REJECTION_STATUSES = new Set([405, 409, 422]);
// Checks started with GITHUB_TOKEN emit no workflow_run event when they finish,
// So a run waits for the post-merge checks on main. The job timeout in
// Dependabot-automerge.yml must stay above this budget.
const MAIN_WAIT_MS = 12 * 60_000;
const POLL_MS = 30_000;
// Production verification starts no attempt after this, so it reports its own
// Failure before the 15-minute job timeout can cut it off.
const VERIFY_WAIT_MS = 12 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const CANONICAL_ORIGIN = "https://westchasegi.com";
const HSTS_MIN_SECONDS = 63_072_000;
// `unstable` means that only checks protection does not require are unclean. The
// Gate judges those itself. Every other state, `blocked` and `behind` included,
// Is GitHub withholding the merge.
const MERGEABLE_STATES = new Set(["clean", "has_hooks", "unstable"]);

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
  const actionsRuns = checkRuns.filter((check) => check.app?.id === GITHUB_ACTIONS_APP_ID);
  const signals = requiredChecks.map((name) => [name, checkState(latestCheck(actionsRuns, name))]);

  // The required checks are workflow jobs. A commit status under one of their
  // Names was posted by something else, and it would satisfy branch protection.
  for (const name of requiredChecks) {
    if (latestStatus(statuses, name)) signals.push([`${name} posted as a status`, "failure"]);
  }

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
  if (policy.eligible) return pull;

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

function isRejection(error) {
  return REJECTION_STATUSES.has(Number(error?.status));
}

// Returns one update when its current head is verified and contains main, or
// Null to move on. Dependabot moves its own branches. A refresh pushed with
// GITHUB_TOKEN would produce a head whose required checks wait for a person's
// Approval, and Dependabot stops rebasing a branch that carries other commits.
async function prepareCandidate(run, pullNumber) {
  const { github, owner, repo, core, mainSha } = run;
  const pull = await admitCandidate(run, pullNumber);
  if (!pull) return null;

  const comparison = await github.rest.repos.compareCommitsWithBasehead({
    owner,
    repo,
    basehead: `${pull.head.sha}...${mainSha}`,
  });
  if (pull.mergeable_state === "dirty" || comparison.data.ahead_by > 0) {
    core.warning(
      `PR #${pullNumber} is behind or conflicts with main and waits for a Dependabot rebase. If none arrives, comment "@dependabot rebase", or "@dependabot recreate" if the branch has commits from anyone else.`,
    );
    return null;
  }

  const gate = await commitGate(github, owner, repo, pull.head.sha);
  if (!gate.passed) {
    core.notice(`PR #${pullNumber} is waiting on exact-head gates: ${gate.missing.join(", ")}`);
    return null;
  }
  return pull;
}

// GitHub computes mergeability in the background and reports null until it is done.
async function readMergeability({ github, owner, repo, clock }, pullNumber) {
  for (let attempt = 1; ; attempt += 1) {
    const { data: pull } = await github.rest.pulls.get({ owner, repo, pull_number: pullNumber });
    if (pull.mergeable !== null || attempt === 5) return pull;
    await clock.sleep(2000);
  }
}

async function mergeCandidate(run, verified) {
  const { github, core, owner, repo } = run;
  const headSha = verified.head.sha;
  const pull = await readMergeability(run, verified.number);
  if (
    pull.head.sha !== headSha ||
    pull.mergeable !== true ||
    !MERGEABLE_STATES.has(pull.mergeable_state)
  ) {
    core.warning(
      `GitHub is withholding the merge of PR #${pull.number} (${pull.mergeable_state}).`,
    );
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

  const run = { github, core, clock, owner, repo, mainSha };
  for (const { number } of updates) {
    const pull = await prepareCandidate(run, number);
    if (pull) {
      // Waiting for main takes minutes. A main that moved meanwhile is not verified.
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

const directives = (value, separator) =>
  (value || "")
    .toLowerCase()
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);

// The security headers next.config.ts sends on every response. A header set by
// Both the config and a route may arrive twice, joined by commas.
function securityHeaderFailures(headers) {
  const everyValueIs = (name, expected) => {
    const values = directives(headers.get(name), ",");
    return values.length > 0 && values.every((value) => value === expected);
  };
  const hsts = directives(headers.get("strict-transport-security"), ";");
  const maxAge = hsts.find((item) => /^max-age=\d+$/.test(item));
  const framingRefused = directives(headers.get("content-security-policy"), ",").some(
    (policy) =>
      directives(policy, ";").find((item) => /^frame-ancestors(\s|$)/.test(item)) ===
      "frame-ancestors 'none'",
  );
  return [
    (!maxAge ||
      Number(maxAge.slice("max-age=".length)) < HSTS_MIN_SECONDS ||
      !hsts.includes("includesubdomains")) &&
      "missing or weak Strict-Transport-Security",
    !everyValueIs("x-content-type-options", "nosniff") && "X-Content-Type-Options is not nosniff",
    !everyValueIs("x-frame-options", "deny") && "X-Frame-Options is not DENY",
    !framingRefused && "Content-Security-Policy does not refuse framing",
  ].filter(Boolean);
}

// Each `failure` returns a fixed description, never response content: JSON.parse
// Errors, for one, quote the body.
const PRODUCTION_ROUTES = [
  {
    path: "/en",
    failure: async (response) =>
      !(await response.text()).includes("Digestive health, in caring hands") &&
      "English homepage heading missing",
  },
  {
    path: "/api/health",
    failure: async (response) => {
      if (!/^application\/json\s*(;|$)/i.test(response.headers.get("content-type") || "")) {
        return "response is not JSON";
      }
      const body = await response.text();
      try {
        return JSON.parse(body)?.status !== "ok" && "health status is not ok";
      } catch {
        return "malformed JSON";
      }
    },
  },
  {
    // Headers only: the sign-in form is never downloaded or submitted.
    path: "/admin/login",
    method: "HEAD",
    failure: (response) => {
      const cache = directives(response.headers.get("cache-control"), ",");
      const missing = ["private", "no-store"].filter((item) => !cache.includes(item));
      return missing.length > 0 && `Cache-Control lacks ${missing.join(" and ")}`;
    },
  },
  {
    // The page's own language and heading. Spanish text elsewhere proves nothing:
    // The language chooser puts some on every locale's page.
    path: "/es/contact",
    failure: async (response) => {
      const body = await response.text();
      if (!/<html\b[^>]*\slang="es"/.test(body)) return "document language is not Spanish";
      return !/<h1\b[^>]*>\s*Contáctenos\s*<\/h1>/.test(body) && "Spanish contact heading missing";
    },
  },
];

async function routeFailures({ path, method = "GET", failure }) {
  const url = `${CANONICAL_ORIGIN}${path}`;
  try {
    const response = await fetch(url, {
      method,
      redirect: "manual",
      headers: { "user-agent": "westchase-gi-production-verifier/1" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.redirected || response.url !== url) return [`${path}: unexpected destination`];
    if (response.status >= 300 && response.status < 400) {
      return [`${path}: unexpected redirect (HTTP ${response.status})`];
    }
    if (response.status !== 200) return [`${path}: HTTP ${response.status}`];
    return [await failure(response), ...securityHeaderFailures(response.headers)]
      .filter(Boolean)
      .map((reason) => `${path}: ${reason}`);
  } catch (error) {
    return [`${path}: ${error?.name === "TimeoutError" ? "timed out" : "network error"}`];
  }
}

async function verifyProduction({ github, context, core, clock = systemClock }) {
  const deadline = clock.now() + VERIFY_WAIT_MS;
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
    lastState = `deployment ${deployment.state}`;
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
    if (deployment.state === "success" && vercel?.state !== "success") {
      lastState = `Vercel status ${vercel?.state || "missing"}`;
    } else if (deployment.state === "success") {
      const failures = (await Promise.all(PRODUCTION_ROUTES.map(routeFailures))).flat();
      if (!failures.length) {
        await core.summary
          .addHeading("Production verified")
          .addTable([
            [
              { data: "Check", header: true },
              { data: "Result", header: true },
            ],
            ["Commit", expectedSha],
            ["Vercel Production", deployment.state],
            ...PRODUCTION_ROUTES.map(({ path }) => [`${CANONICAL_ORIGIN}${path}`, "verified"]),
          ])
          .write();
        return;
      }
      lastState = failures.join("; ");
    }

    if (attempt === attempts || clock.now() + POLL_MS >= deadline) break;
    await clock.sleep(POLL_MS);
  }

  throw new Error(`Production did not become verifiably healthy for ${expectedSha} (${lastState})`);
}

module.exports = {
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
};
