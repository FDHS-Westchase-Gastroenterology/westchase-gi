"use strict";

// Shared pull-request file scoping and GitHub Actions summary/output reporting
// For required workflows that fast-skip irrelevant changes while always
// Reporting their check.

// GitHub's list-files endpoint stops at this many files without saying so.
const MAX_LISTED_FILES = 3000;

function createFileScope({ flag, patterns, verb, matchPhrase, skipWhen, report }) {
  const isInput = (file) => patterns.some((pattern) => pattern.test(file));
  const result = (value, reason) => ({ [flag]: value, reason });

  function scopeForFiles(files, expectedCount) {
    if (!Array.isArray(files) || files.length === 0) {
      return result(true, "the changed-file list is empty");
    }
    if (files.length >= MAX_LISTED_FILES) {
      return result(true, `the changed-file list reached ${MAX_LISTED_FILES} files`);
    }
    if (files.length !== expectedCount) {
      return result(
        true,
        `GitHub listed ${files.length} changed files but reported ${expectedCount}`,
      );
    }
    if (files.some((file) => !file?.filename)) {
      return result(true, "a changed file has no name");
    }
    const names = files.flatMap((file) =>
      file.previous_filename ? [file.filename, file.previous_filename] : [file.filename],
    );
    const input = names.find(isInput);
    return input === undefined
      ? result(false, `none of the ${files.length} changed files ${matchPhrase}`)
      : result(true, `${input} ${matchPhrase}`);
  }

  async function resolveScope({ github, context }) {
    if (context.eventName !== "pull_request") {
      return result(true, `${context.eventName} runs always ${verb}`);
    }
    if (skipWhen !== undefined) {
      try {
        const skippedReason = await skipWhen({ github, context });
        if (skippedReason !== null) return result(false, skippedReason);
      } catch (error) {
        const status = error?.status ? ` (HTTP ${error.status})` : "";
        return result(true, `skip eligibility could not be checked${status}`);
      }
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
      return result(true, `the changed files could not be listed${status}`);
    }
  }

  /** The workflow's step: decides, reports the decision, and returns it. */
  async function run({ github, context, core }) {
    const { [flag]: value, reason } = await resolveScope({ github, context });
    await reportScope({ core, ...report, value, reason });
    return value;
  }

  return { isInput, scopeForFiles, resolveScope, run };
}

async function reportScope({ core, outputName, value, reason, runHeading, skipHeading }) {
  // Set before the summary is written, so a summary failure cannot lose it.
  core.setOutput(outputName, String(value));
  // File names in the reason come from the pull request: keep one safe line.
  const plain = reason.replaceAll(/[^\w ./()[\]-]/gu, "?");
  const outcome = value ? runHeading : skipHeading;
  core.info(`${outcome}: ${plain}`);
  await core.summary.addRaw(`**${outcome}:** \`${plain}\``, true).write();
}

module.exports = { MAX_LISTED_FILES, createFileScope, reportScope };
