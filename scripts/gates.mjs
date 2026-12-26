#!/usr/bin/env node
/**
 * The credential-free checks of CI `quality` and `react-doctor`, in one pass.
 *
 *   npm run gates
 *   npm run gates -- --fresh    runs every check, whatever passed before
 *
 * A check whose inputs are identical to a run it passed does not run again (gate-passes.mjs), and
 * its line says so.
 * The read-only checks run together, except that the large ones take turns; the build runs after
 * them, because React Doctor reads the `.next/` output the build rewrites. A clean gate prints one
 * line when it finishes. A failing gate prints its full output, and every gate still runs, so one
 * pass reports every failure.
 * CI also scans for secrets with Trivy. Motion review and visual evidence are judgment gates.
 * Neither is checked here.
 */
import { spawn } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { trunkWithSameBuild } from "./build-scope.mjs";
import { openPasses } from "./gate-passes.mjs";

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

/**
 * Next starts a worker for every core but one. Two prerender this site as fast on an 8-core machine
 * for two thirds of the CPU, because each worker loads the whole server first. next.config.ts reads this.
 */
function buildEnv() {
  const env = { NEXT_BUILD_WORKERS: "2", ...process.env };
  return existsSync(join(repoRoot, ".env.local")) ? env : { ...NO_CREDENTIALS_ENV, ...env };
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

const isMarkdown = (file) => file.endsWith(".md");

/**
 * The tests of `scripts/` start most of the processes and load no interface code: only `scripts/`,
 * `test/`, `supabase/`, `src/platform/` and `src/domains/`. So they are a gate of their own, which an
 * interface change leaves alone. Every file `npm run test:unit` matches is in one gate or the other.
 */
const isScriptTest = (file) => file.startsWith("test/unit/scripts/");
const isInterface = (file) => /^src\/(?:app|design|portal|site)\//u.test(file);
const UNIT_TESTS = globSync("test/unit/**/*.test.ts", { cwd: repoRoot }).toSorted();

/** `npm run test:unit` for some of its files. Fewer at once costs less CPU than one for each core. */
const unitTests = (files) => ({
  command: "node",
  args: [
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "--import",
    "./test/register.mjs",
    "--test",
    "--test-concurrency=2",
    ...files,
  ],
  problem: skipProblem,
});

/** What `verify-review-flyers.mjs` opens, and what decides the packages it decodes with. */
const isFlyerInput = (file) =>
  /^(?:private\/review-flyers\/|scripts\/verify-review-flyers\.mjs$|src\/domains\/practice\/review-targets\.json$|package(?:-lock)?\.json$|node_modules\/)/u.test(
    file,
  );

/**
 * A `large` gate needs more than 1 GB, so those run one at a time, in this order.
 * `reads` names the files that can change a result; without it, every file can. `always` marks a gate
 * whose answer depends on what git tracks as well as on the files.
 */
const READ_ONLY_GATES = [
  {
    name: "react-doctor",
    command: installed("react-doctor"),
    args: ["--verbose"],
    problem: doctorProblem,
    env: doctorEnv,
    large: true,
    reads: (file) => !isMarkdown(file),
  },
  { name: "local-only:check", command: "npm", args: ["run", "local-only:check"], always: true },
  { name: "local-only:verify", command: "npm", args: ["run", "local-only:verify"], always: true },
  { name: "docs:check", command: "npm", args: ["run", "docs:check"], always: true },
  {
    name: "workflow-scripts",
    command: "node",
    args: ["--test", ".github/scripts/*.test.cjs"],
  },
  {
    name: "oxlint",
    command: installed("oxlint"),
    args: ["--deny-warnings"],
    large: true,
    reads: (file) => !isMarkdown(file),
  },
  { name: "oxfmt --check", command: installed("oxfmt"), args: ["--check", "--threads=1"] },
  {
    name: "review-flyers",
    command: "node",
    args: ["scripts/verify-review-flyers.mjs"],
    reads: isFlyerInput,
  },
  {
    name: "test:unit",
    ...unitTests(UNIT_TESTS.filter((file) => !isScriptTest(file))),
    reads: (file) => !isMarkdown(file),
  },
  {
    name: "test:unit scripts",
    ...unitTests(UNIT_TESTS.filter(isScriptTest)),
    reads: (file) => !isMarkdown(file) && !isInterface(file),
  },
];

const BUILD_GATE = {
  name: "build",
  command: "npm",
  args: ["run", "build"],
  env: buildEnv,
  reads: (file) => !isMarkdown(file),
};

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

const passes = openPasses(repoRoot);
const fresh = process.argv.includes("--fresh");
const ran = [];

/** Runs and reports one gate, unless it passed on these inputs; returns its name if it failed. */
async function report(gate) {
  const passedAt = fresh || gate.always ? null : passes.passedAt(gate);
  if (passedAt !== null) {
    console.log(`gates: ${gate.name} unchanged since it passed ${passedAt.toLocaleString()}`);
    return null;
  }
  const started = Date.now();
  const { output, problem: failure } = await execute(gate);
  const problem = failure ?? gate.problem?.(output) ?? null;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (problem === null) {
    ran.push(gate);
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

passes.record(ran.filter((gate) => !gate.always));

const failed = results.filter((name) => name !== null);
const tail = failed.length > 0 ? `; failed: ${failed.join(", ")}` : "";
const seconds = ((Date.now() - started) / 1000).toFixed(1);
const reused = results.length - failed.length - ran.length;
const reuse = reused > 0 ? ` (${ran.length} run now, ${reused} unchanged; --fresh runs all)` : "";
console.log(
  `gates: ${results.length - failed.length} of ${results.length} clean in ${seconds}s${reuse}${tail}. ` +
    "Motion review and visual evidence are not checked here.",
);
process.exitCode = failed.length > 0 ? 1 : 0;
