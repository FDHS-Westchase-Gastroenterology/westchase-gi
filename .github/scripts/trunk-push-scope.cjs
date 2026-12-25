"use strict";

// Shared check for workflows that run on every push to an integration branch
// Which also ships through a pull request. The pull request copy only adds work
// When the base branch has commits the pushed head does not yet contain.

// Branches whose every push runs both `ci.yml` and `container-image.yml`, and
// Which also ship through a pull request, so each commit would run twice.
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
  // Set before the summary is written, so a summary failure cannot lose it.
  core.setOutput("should_run", String(shouldRun));
  const plain = reason.replaceAll(/[^\w ./()[\]-]/gu, "?");
  const outcome = shouldRun ? "Full quality suite" : "Quality suite skipped";
  core.info(`${outcome}: ${plain}`);
  await core.summary.addRaw(`**${outcome}:** \`${plain}\``, true).write();
}

module.exports = {
  PUSH_BUILT_BRANCHES,
  pushRunBuildsSameTree,
  resolveQualityScope,
  runQualityScope,
};
