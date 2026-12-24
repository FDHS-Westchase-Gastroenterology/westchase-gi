"use strict";

// Decides whether the container-image job runs its full build, route checks and
// Scans. Every push and manual run does. A pull request does when it changes a
// File below, or when its file list cannot be trusted to be complete. The pull
// Request that ships a trunk does not when the trunk's own push run builds the
// Same tree.

// GitHub's list-files endpoint stops at this many files without saying so.
const MAX_LISTED_FILES = 3000;

// Files the image, its build or its scans read. The build also type-checks the
// TypeScript under test/ and scripts/, which never reaches the image; the
// Required `quality` job runs the same `npm run build` on every pull request.
const BUILD_INPUTS = [
  /^Dockerfile(?:\.dockerignore)?$/u,
  /^\.dockerignore$/u,
  /^package(?:-lock)?\.json$/u,
  /^next\.config\.[^/]+$/u,
  /^tsconfig\.json$/u,
  /^postcss\.config\.[^/]+$/u,
  /^src\//u,
  /^public\//u,
  // Next.config.ts traces these into the standalone server
  // (outputFileTracingIncludes).
  /^private\/review-flyers\//u,
  /^\.github\/workflows\/container-image\.yml$/u,
  /^\.github\/scripts\/container-image-scope\.cjs$/u,
  /^\.github\/scripts\/check-trivy-secret-canary\.cjs$/u,
  /^\.github\/trivy-secret\.yaml$/u,
  // Trivy reads these from the working directory without being told to.
  /^\.trivyignore(?:\.yaml)?$/u,
  /^trivy\.yaml$/u,
];

// Branches whose every push runs this job (container-image.yml `push:`) and
// Which also ship through a pull request, so each commit would build twice.
const PUSH_BUILT_BRANCHES = ["portal/appointment-workflow-experience"];

const isBuildInput = (file) => BUILD_INPUTS.some((pattern) => pattern.test(file));

/**
 * `files` are entries from GitHub's list-files endpoint. A rename counts under
 * both names, so moving a file out of src/ still builds. `expectedCount` is the
 * pull request's own changed-file count.
 */
function scopeForFiles(files, expectedCount) {
  if (!Array.isArray(files) || files.length === 0) {
    return { shouldBuild: true, reason: "the changed-file list is empty" };
  }
  if (files.length >= MAX_LISTED_FILES) {
    return { shouldBuild: true, reason: `the changed-file list reached ${MAX_LISTED_FILES} files` };
  }
  if (files.length !== expectedCount) {
    return {
      shouldBuild: true,
      reason: `GitHub listed ${files.length} changed files but reported ${expectedCount}`,
    };
  }
  if (files.some((file) => !file?.filename)) {
    return { shouldBuild: true, reason: "a changed file has no name" };
  }
  const names = files.flatMap((file) =>
    file.previous_filename ? [file.filename, file.previous_filename] : [file.filename],
  );
  const input = names.find(isBuildInput);
  return input === undefined
    ? { shouldBuild: false, reason: `none of the ${files.length} changed files is a build input` }
    : { shouldBuild: true, reason: `${input} is a build input` };
}

/**
 * Whether the push run for this pull request's head builds the same tree. A
 * pull request run builds the head merged into its base, which equals the head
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

async function resolveScope({ github, context }) {
  if (context.eventName !== "pull_request") {
    return { shouldBuild: true, reason: `${context.eventName} runs always build` };
  }
  if (await pushRunBuildsSameTree({ github, context })) {
    return { shouldBuild: false, reason: "the push run for this commit builds the same tree" };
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
    return { shouldBuild: true, reason: `the changed files could not be listed${status}` };
  }
}

async function run({ github, context, core }) {
  const { shouldBuild, reason } = await resolveScope({ github, context });
  // Set before the summary is written, so a summary failure cannot lose it.
  core.setOutput("should_build", String(shouldBuild));
  // A file name in the reason comes from the pull request: keep it on one line
  // And out of Markdown.
  const plain = reason.replaceAll(/[^\w ./()[\]-]/gu, "?");
  const outcome = shouldBuild ? "Full build, route checks and scans" : "Image build skipped";
  core.info(`${outcome}: ${plain}`);
  await core.summary.addRaw(`**${outcome}:** \`${plain}\``, true).write();
}

module.exports = {
  MAX_LISTED_FILES,
  PUSH_BUILT_BRANCHES,
  isBuildInput,
  resolveScope,
  run,
  scopeForFiles,
};
