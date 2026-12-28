"use strict";

/* oxlint-disable typescript/no-require-imports -- CommonJS workflow module intentionally uses require(). */

// Decides whether the container-image job runs its full build, route checks and
// Scans. Every push and manual run does. A pull request does when it changes a
// File below, or when its file list cannot be trusted to be complete. The pull
// Request that ships a trunk does not when the trunk's own push run builds the
// Same tree.

const { MAX_LISTED_FILES, createFileScope, reportScope } = require("./pr-scope.cjs");
const { PUSH_BUILT_BRANCHES, pushRunBuildsSameTree } = require("./trunk-push-scope.cjs");

// Files the image, its build or its scans read. The build also type-checks the
// TypeScript under medplum/, workers/, test/ and scripts/, which never reaches
// The image; the required `quality` job runs the same `npm run build` on every pull request.
const BUILD_INPUTS = [
  /^Dockerfile(?:\.dockerignore)?$/u,
  /^\.dockerignore$/u,
  /^package(?:-lock)?\.json$/u,
  /^next\.config\.[^/]+$/u,
  /^tsconfig\.json$/u,
  /^postcss\.config\.[^/]+$/u,
  /^src\//u,
  /^public\//u,
  // The definitions this image works with. Every change to them changes it.
  /^medplum\/manifest\.json$/u,
  // Next.config.ts traces these into the standalone server
  // (outputFileTracingIncludes).
  /^private\/review-flyers\//u,
  /^\.github\/workflows\/container-image\.yml$/u,
  /^\.github\/scripts\/container-image-scope\.cjs$/u,
  /^\.github\/scripts\/pr-scope\.cjs$/u,
  /^\.github\/scripts\/trunk-push-scope\.cjs$/u,
  /^\.github\/scripts\/check-trivy-secret-canary\.cjs$/u,
  /^\.github\/trivy-secret\.yaml$/u,
  // Trivy reads these from the working directory without being told to.
  /^\.trivyignore(?:\.yaml)?$/u,
  /^trivy\.yaml$/u,
];

const {
  isInput: isBuildInput,
  scopeForFiles,
  resolveScope,
} = createFileScope({
  flag: "shouldBuild",
  patterns: BUILD_INPUTS,
  verb: "build",
  matchPhrase: "is a build input",
  skipWhen: async (args) =>
    (await pushRunBuildsSameTree(args))
      ? "the push run for this commit builds the same tree"
      : null,
});

async function run({ github, context, core }) {
  const { shouldBuild, reason } = await resolveScope({ github, context });
  await reportScope({
    core,
    outputName: "should_build",
    value: shouldBuild,
    reason,
    runHeading: "Full build, route checks and scans",
    skipHeading: "Image build skipped",
  });
}

module.exports = {
  MAX_LISTED_FILES,
  PUSH_BUILT_BRANCHES,
  isBuildInput,
  resolveScope,
  run,
  scopeForFiles,
};
