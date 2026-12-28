"use strict";

/* oxlint-disable typescript/no-require-imports -- CommonJS workflow module intentionally uses require(). */

// Shared check for workflows that run on every push to an integration branch
// Which also ships through a pull request. The pull request copy only adds work
// When the base branch has commits the pushed head does not yet contain.

const { reportScope } = require("./pr-scope.cjs");

// Branches whose every push runs `ci.yml`, `container-image.yml` and
// `medplum-integration.yml`, and which also ship through a pull request, so each
// Commit would run twice.
const PUSH_BUILT_BRANCHES = ["portal/appointment-workflow-experience"];

/**
 * Whether the push run for this pull request's head checks the same tree. A
 * pull request run checks the head merged into its base, which equals the head
 * only while the base has nothing the head lacks. False when it cannot tell.
 */
async function pushRunBuildsSameTree({ github, context }) {
  try {
    const { head, base } = context.payload.pull_request;
    if (!PUSH_BUILT_BRANCHES.includes(head.ref)) return false;
    if (head.repo.full_name !== base.repo.full_name) return false;
    const { data } = await github.rest.repos.compareCommitsWithBasehead({
      ...context.repo,
      basehead: `${base.ref}...${head.sha}`,
      per_page: 1,
    });
    return data.behind_by === 0;
  } catch {
    return false;
  }
}

async function resolveQualityScope({ github, context }) {
  if (context.eventName !== "pull_request") {
    return { shouldRun: true, reason: `${context.eventName} runs always verify` };
  }
  if (await pushRunBuildsSameTree({ github, context })) {
    return { shouldRun: false, reason: "the push run for this commit verifies the same tree" };
  }
  return { shouldRun: true, reason: "no matching push run verifies this pull request tree" };
}

async function runQualityScope({ github, context, core }) {
  const { shouldRun, reason } = await resolveQualityScope({ github, context });
  await reportScope({
    core,
    outputName: "should_run",
    value: shouldRun,
    reason,
    runHeading: "Full quality suite",
    skipHeading: "Quality suite skipped",
  });
}

module.exports = {
  PUSH_BUILT_BRANCHES,
  pushRunBuildsSameTree,
  resolveQualityScope,
  runQualityScope,
};
