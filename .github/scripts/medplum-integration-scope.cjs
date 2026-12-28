"use strict";

/* oxlint-disable typescript/no-require-imports -- CommonJS workflow module intentionally uses require(). */

// Decides whether the medplum-integration job starts its servers and runs its
// Suites. Every push and manual run does. A pull request does when it changes a
// File below, or when its file list cannot be trusted to be complete. The pull
// Request that ships a trunk does not when the trunk's own push run tests the
// Same tree.

const { createFileScope, reportScope } = require("./pr-scope.cjs");
const { pushRunBuildsSameTree } = require("./trunk-push-scope.cjs");

// What the suites load. The public site's pages and texts and the design
// Components are not part of it; `quality` tests those.
const TEST_INPUTS = [
  /^src\/(?!site\/|design\/)/u,
  /^(?:medplum|workers|scripts|test)\//u,
  /^package(?:-lock)?\.json$/u,
  /^tsconfig\.json$/u,
  /^next\.config\.[^/]+$/u,
  /^\.nvmrc$/u,
  /^\.github\/workflows\/medplum-integration\.yml$/u,
  /^\.github\/scripts\/(?:medplum-integration|pr|trunk-push)-scope\.cjs$/u,
];

const {
  isInput: isTestInput,
  scopeForFiles,
  resolveScope,
} = createFileScope({
  flag: "shouldTest",
  patterns: TEST_INPUTS,
  verb: "test",
  matchPhrase: "is part of what the suites test",
  skipWhen: async (args) =>
    (await pushRunBuildsSameTree(args)) ? "the push run for this commit tests the same tree" : null,
});

async function run({ github, context, core }) {
  const { shouldTest, reason } = await resolveScope({ github, context });
  await reportScope({
    core,
    outputName: "should_test",
    value: shouldTest,
    reason,
    runHeading: "Every suite on the real servers",
    skipHeading: "Medplum suites skipped",
  });
}

module.exports = { isTestInput, resolveScope, run, scopeForFiles };
