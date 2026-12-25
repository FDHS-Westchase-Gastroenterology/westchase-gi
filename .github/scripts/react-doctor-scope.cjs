"use strict";

/* oxlint-disable typescript/no-require-imports -- CommonJS workflow module intentionally uses require(). */

// Decides whether the react-doctor job needs a full checkout and scan. Every
// Push and manual run does. A pull request does when it changes a file React
// Doctor inspects (or a config/workflow that shapes it), or when its file list
// Cannot be trusted to be complete.

const { MAX_LISTED_FILES, createFileScope, reportScope } = require("./pr-scope.cjs");

const SCAN_INPUTS = [
  /\.(?:[cm]?[jt]sx?|css|scss|less|json|svg)$/iu,
  /^next\.config\.[^/]+$/u,
  /^postcss\.config\.[^/]+$/u,
  /^\.oxlintrc(?:\.json)?$/u,
  /^react-doctor\.config\.[^/]+$/u,
  /^\.github\/workflows\/react-doctor\.yml$/u,
  /^\.github\/scripts\/pr-scope\.cjs$/u,
  /^\.github\/scripts\/react-doctor-scope\.cjs$/u,
];

const {
  isInput: isScanInput,
  scopeForFiles,
  resolveScope,
} = createFileScope({
  flag: "shouldScan",
  patterns: SCAN_INPUTS,
  verb: "scan",
  matchPhrase: "can affect React Doctor",
});

async function run({ github, context, core }) {
  const { shouldScan, reason } = await resolveScope({ github, context });
  await reportScope({
    core,
    outputName: "should_scan",
    value: shouldScan,
    reason,
    runHeading: "Full React Doctor scan",
    skipHeading: "React Doctor scan skipped",
  });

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
