#!/usr/bin/env node
/**
 * The credential-free checks of CI `quality` and `react-doctor`, in one pass.
 *
 *   npm run gates
 *
 * The read-only checks run together, except that the large ones take turns; the build runs after
 * them, because React Doctor reads the `.next/` output the build rewrites. A clean gate prints one
 * line when it finishes. A failing gate prints its full output, and every gate still runs, so one
 * pass reports every failure.
 * CI also scans for secrets with Trivy. Motion review and visual evidence are judgment gates.
 * Neither is checked here.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { trunkWithSameBuild } from "./build-scope.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The placeholders CI `quality` builds with: a checkout with no .env.local builds against these.
 * Variables already in the environment win.
 */
const NO_CREDENTIALS_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "ci-public-placeholder",
  SUPABASE_SERVICE_ROLE_KEY: "ci-server-placeholder",
  PORTAL_BASE_URL: "http://localhost:3100",
};

function buildEnv() {
  return existsSync(join(repoRoot, ".env.local"))
    ? process.env
    : { ...NO_CREDENTIALS_ENV, ...process.env };
}

/** React Doctor passes at a score of 100; its exit status alone does not say so. */
function doctorProblem(output) {
  const score = /Score:\s*(\d+)\s*\/\s*100/.exec(output);
  if (score === null) return "no score in the output";
  return score[1] === "100" ? null : `score ${score[1]} of 100`;
}

/** A skipped test shows in Node's summary; a skipped suite counts as zero there but is marked. */
function skipProblem(output) {
  return /# SKIP\b|^\S+ skipped [1-9]/m.test(output) ? "a unit test was skipped" : null;
}

/** The version package-lock.json pins. Unlike `npx`, this never falls back to the registry. */
const installed = (name) => join(repoRoot, "node_modules", ".bin", name);

/**
 * React Doctor defaults to one worker per core, which costs 2 GB. Two workers finish sooner on an
 * 8 GB machine and find the same things. A value already in the environment wins.
 */
function doctorEnv() {
  return { REACT_DOCTOR_PARALLEL: "2", ...process.env };
}

/** A `large` gate needs more than 1 GB, so those run one at a time, in this order. */
const READ_ONLY_GATES = [
  {
    name: "react-doctor",
    command: installed("react-doctor"),
    args: ["--verbose"],
    problem: doctorProblem,
    env: doctorEnv,
    large: true,
  },
  { name: "local-only:check", command: "npm", args: ["run", "local-only:check"] },
  { name: "local-only:verify", command: "npm", args: ["run", "local-only:verify"] },
  { name: "docs:check", command: "npm", args: ["run", "docs:check"] },
  {
    name: "workflow-scripts",
    command: "node",
    args: ["--test", ".github/scripts/*.test.cjs"],
  },
  { name: "oxlint", command: installed("oxlint"), args: ["--deny-warnings"], large: true },
  { name: "oxfmt --check", command: installed("oxfmt"), args: ["--check"] },
  { name: "review-flyers", command: "node", args: ["scripts/verify-review-flyers.mjs"] },
  { name: "test:unit", command: "npm", args: ["run", "test:unit"], problem: skipProblem },
];

const BUILD_GATE = { name: "build", command: "npm", args: ["run", "build"], env: buildEnv };

/** Runs one gate to its end. Resolves whatever happens, so no gate hides another. */
function execute(gate) {
  return new Promise((settle) => {
    const chunks = [];
    const child = spawn(gate.command, gate.args, {
      cwd: repoRoot,
      env: { ...(gate.env?.() ?? process.env), NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const finish = (problem) => settle({ output: Buffer.concat(chunks).toString("utf8"), problem });
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => finish(error.message));
    child.on("close", (status, signal) => {
      finish(status === 0 ? null : signal ? `killed by ${signal}` : `exit status ${status}`);
    });
  });
}

/** Runs and reports one gate; returns its name if it failed. */
async function report(gate) {
  const started = Date.now();
  const { output, problem: failure } = await execute(gate);
  const problem = failure ?? gate.problem?.(output) ?? null;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (problem === null) {
    console.log(`gates: ${gate.name} clean (${seconds}s)`);
    return null;
  }
  console.log(`gates: ${gate.name} FAILED (${seconds}s): ${problem}\n${output.trimEnd()}`);
  return gate.name;
}

let largeTurn = Promise.resolve();

/** Starts one gate, or queues it behind the large gates before it. */
function runGate(gate) {
  if (!gate.large) return report(gate);
  largeTurn = largeTurn.then(() => report(gate));
  return largeTurn;
}

const started = Date.now();
const results = await Promise.all(READ_ONLY_GATES.map(runGate));
const sameBuild = process.argv.includes("--build") ? null : trunkWithSameBuild(repoRoot);
if (sameBuild === null) {
  results.push(await runGate(BUILD_GATE));
} else {
  console.log(
    `gates: build NOT RUN: only docs and workflow files differ from ${sameBuild}. ` +
      "CI builds the pull request; `npm run gates -- --build` builds here.",
  );
}

const failed = results.filter((name) => name !== null);
const tail = failed.length > 0 ? `; failed: ${failed.join(", ")}` : "";
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  `gates: ${results.length - failed.length} of ${results.length} clean in ${seconds}s${tail}. ` +
    "Motion review and visual evidence are not checked here.",
);
process.exitCode = failed.length > 0 ? 1 : 0;
