"use strict";

// Decides whether the react-doctor job needs a full checkout and scan. Every
// Push and manual run does. A pull request does when it changes a file React
// Doctor inspects (or a config/workflow that shapes it), or when its file list
// Cannot be trusted to be complete.

// GitHub's list-files endpoint stops at this many files without saying so.
const MAX_LISTED_FILES = 3000;

const SCAN_INPUTS = [
  /\.(?:[cm]?[jt]sx?|css|scss|less|json|svg)$/iu,
  /^next\.config\.[^/]+$/u,
  /^postcss\.config\.[^/]+$/u,
  /^\.oxlintrc(?:\.json)?$/u,
  /^react-doctor\.config\.[^/]+$/u,
  /^\.github\/workflows\/react-doctor\.yml$/u,
  /^\.github\/scripts\/react-doctor-scope\.cjs$/u,
];

const isScanInput = (file) => SCAN_INPUTS.some((pattern) => pattern.test(file));

/**
 * `files` are entries from GitHub's list-files endpoint. A rename counts under
 * both names, so moving or deleting a source file still scans. `expectedCount`
 * is the pull request's own changed-file count.
 */
function scopeForFiles(files, expectedCount) {
  if (!Array.isArray(files) || files.length === 0) {
    return { shouldScan: true, reason: "the changed-file list is empty" };
  }
  if (files.length >= MAX_LISTED_FILES) {
    return { shouldScan: true, reason: `the changed-file list reached ${MAX_LISTED_FILES} files` };
  }
  if (files.length !== expectedCount) {
    return {
      shouldScan: true,
      reason: `GitHub listed ${files.length} changed files but reported ${expectedCount}`,
    };
  }
  if (files.some((file) => !file?.filename)) {
    return { shouldScan: true, reason: "a changed file has no name" };
  }
  const names = files.flatMap((file) =>
    file.previous_filename ? [file.filename, file.previous_filename] : [file.filename],
  );
  const input = names.find(isScanInput);
  return input === undefined
    ? {
        shouldScan: false,
        reason: `none of the ${files.length} changed files can affect React Doctor`,
      }
    : { shouldScan: true, reason: `${input} can affect React Doctor` };
}

async function resolveScope({ github, context }) {
  if (context.eventName !== "pull_request") {
    return { shouldScan: true, reason: `${context.eventName} runs always scan` };
  }
  try {
    const { number, changed_files: expectedCount } = context.payload.pull_request;
    const files = await github.paginate(github.rest.pulls.listFiles, {
      ...context.repo,
      pull_number: number,
      per_page: 100,
    });
    return scopeForFiles(files, expectedCount);
  } catch (error) {
    // The status is enough to diagnose; the message can carry request details.
    const status = error?.status ? ` (HTTP ${error.status})` : "";
    return { shouldScan: true, reason: `the changed files could not be listed${status}` };
  }
}

async function run({ github, context, core }) {
  const { shouldScan, reason } = await resolveScope({ github, context });
  // Set before posting status/summary, so a downstream failure cannot lose it.
  core.setOutput("should_scan", String(shouldScan));
  // File names in the reason come from the pull request: keep one safe line.
  const plain = reason.replaceAll(/[^\w ./()[\]-]/gu, "?");
  const outcome = shouldScan ? "Full React Doctor scan" : "React Doctor scan skipped";
  core.info(`${outcome}: ${plain}`);
  await core.summary.addRaw(`**${outcome}:** \`${plain}\``, true).write();

  if (!shouldScan && context.eventName === "pull_request") {
    // Matches the commit status format millionco/react-doctor posts when no
    // React-eligible files changed, which dependency-automation.cjs accepts.
    await github.rest.repos.createCommitStatus({
      ...context.repo,
      sha: context.payload.pull_request.head.sha,
      state: "success",
      context: "React Doctor",
      description: "Skipped — no React-eligible files changed",
      target_url: `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`,
    });
  }
}

module.exports = { MAX_LISTED_FILES, isScanInput, resolveScope, run, scopeForFiles };
