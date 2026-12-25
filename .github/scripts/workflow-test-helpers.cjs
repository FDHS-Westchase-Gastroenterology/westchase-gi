"use strict";

/* oxlint-disable typescript/no-require-imports -- CommonJS test helper intentionally uses require(). */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const readRepo = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const listed = (...names) => names.map((filename) => ({ filename }));

/** The lines nested under a top-level workflow key. */
function section(workflow, key) {
  const lines = workflow.split("\n");
  const start = lines.indexOf(`${key}:`);
  assert.notEqual(start, -1, `${key} is missing`);
  const length = lines.slice(start + 1).findIndex((line) => /^\S/u.test(line));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join("\n");
}

/** Each step of the workflow's job, as text. */
const jobSteps = (workflow) =>
  section(workflow, "jobs")
    .split(/^ {4}steps:\n/mu)[1]
    .split(/^ {6}- /mu)
    .slice(1);

function fakeCore() {
  const written = { outputs: {}, summary: "" };
  const summary = {
    addRaw(text) {
      written.summary += text;
      return summary;
    },
    async write() {},
  };
  return {
    written,
    core: {
      setOutput: (name, value) => {
        written.outputs[name] = value;
      },
      info: () => {},
      summary,
    },
  };
}

function pullRequest(files, changedFiles = files.length) {
  const calls = [];
  const statuses = [];
  const listFiles = () => {};
  return {
    calls,
    statuses,
    context: {
      eventName: "pull_request",
      repo: { owner: "owner", repo: "repo" },
      serverUrl: "https://github.com",
      runId: 42,
      payload: {
        pull_request: {
          number: 7,
          changed_files: changedFiles,
          head: { sha: "abc123" },
        },
      },
    },
    github: {
      rest: {
        pulls: { listFiles },
        repos: {
          async createCommitStatus(body) {
            statuses.push(body);
          },
        },
      },
      async paginate(endpoint, options) {
        assert.equal(endpoint, listFiles);
        calls.push(options);
        return files;
      },
    },
  };
}

function trunkPullRequest(
  { behind = 0, headRepo = "owner/repo", ref },
  files = listed("src/proxy.ts"),
) {
  const request = pullRequest(files);
  const compared = [];
  request.context.payload.pull_request.head = {
    ref,
    sha: "head-sha",
    repo: { full_name: headRepo },
  };
  request.context.payload.pull_request.base = { ref: "main", repo: { full_name: "owner/repo" } };
  request.github.rest.repos.compareCommitsWithBasehead = async ({ basehead }) => {
    compared.push(basehead);
    return { data: { behind_by: behind } };
  };
  return { ...request, compared };
}

module.exports = { fakeCore, jobSteps, listed, pullRequest, readRepo, section, trunkPullRequest };
