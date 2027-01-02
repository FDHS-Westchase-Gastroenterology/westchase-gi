#!/usr/bin/env node
/**
 * The one guard against machine-local directories reaching a pull request.
 *
 * Every consumer reads local-only-paths.json through this module. Zero local imports so
 * tests and hooks can run it standalone with only local-only-paths.json and .gitignore.
 */

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = join(repoRoot, "local-only-paths.json");

const BEGIN =
  "# BEGIN generated from local-only-paths.json -- edit that file, then run `npm run local-only:write`";
const END = "# END generated from local-only-paths.json";

const matches = (pattern, path) =>
  pattern.endsWith("/")
    ? path === pattern.slice(0, -1) || path.startsWith(pattern)
    : path === pattern;

function assertManifestSane(manifest) {
  const problems = [];
  const seen = new Set();
  for (const entry of manifest.localOnly) {
    if (seen.has(entry.path)) problems.push(`duplicate localOnly entry "${entry.path}"`);
    seen.add(entry.path);
    for (const keep of manifest.loadBearing) {
      if (matches(keep.path, entry.path) || matches(entry.path, keep.path)) {
        problems.push(
          `localOnly entry "${entry.path}" overlaps load-bearing path "${keep.path}". ${keep.reason}`,
        );
      }
    }
    for (const allowed of entry.except ?? []) {
      if (!allowed.startsWith(entry.path) || allowed === entry.path) {
        problems.push(`except "${allowed}" is not beneath localOnly entry "${entry.path}"`);
      }
      if (entry.gitignore.endsWith("/")) {
        problems.push(
          `localOnly entry "${entry.path}" has an except but its gitignore rule "${entry.gitignore}" ignores the whole directory, so git could never re-include "${allowed}". Ignore the contents instead (for example "/${entry.path}*").`,
        );
      }
    }
  }
  if (problems.length) {
    throw new Error(
      "local-only-paths.json is unsafe and the guard will not run:\n  - " + problems.join("\n  - "),
    );
  }
}

export function loadManifest(file = MANIFEST) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  assertManifestSane(raw);
  return raw;
}

const SECRET_PATHS = [
  { path: ".env.local", pattern: /(?:^|\/)\.env\.local$/ },
  { path: "secrets/", pattern: /(?:^|\/)secrets(?:\/|$)/ },
];

export function classifyPath(path, manifest) {
  const normalised = String(path).replace(/^\.\//, "").replace(/\\/g, "/");
  const secret = SECRET_PATHS.find(({ pattern }) => pattern.test(normalised));
  if (secret) return secret;
  if (manifest.loadBearing.some((keep) => matches(keep.path, normalised))) return null;
  return (
    manifest.localOnly.find(
      (entry) =>
        matches(entry.path, normalised) &&
        !(entry.except ?? []).some((allowed) => matches(allowed, normalised)),
    ) ?? null
  );
}

const findViolations = (paths, manifest) =>
  paths.flatMap((path) => {
    const entry = path ? classifyPath(path, manifest) : null;
    return entry ? [{ path, entry }] : [];
  });

function renderGitignoreBlock(manifest) {
  return [
    BEGIN,
    "# Machine-local tooling, agent scratch and generated design output. These are never",
    "# part of the product and only bloat review. See local-only-paths.json for why each",
    "# entry is here and which paths are deliberately NOT in this list.",
    ...manifest.localOnly.flatMap((entry) => [
      entry.gitignore,
      ...(entry.except ?? []).map((allowed) => `!/${allowed}`),
    ]),
    END,
  ].join("\n");
}

function spliceBlock(text, block, begin, end) {
  const b = text.indexOf(begin);
  const e = text.indexOf(end);
  return b !== -1 && e !== -1 && e > b
    ? text.slice(0, b) + block + text.slice(e + end.length)
    : `${text.replace(/\s*$/, "")}\n\n${block}\n`;
}

function gitPaths(args) {
  const r = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.split("\0").filter(Boolean);
}

function report(violations, what) {
  if (!violations.length) {
    console.log(`local-only guard: clean (${what})`);
    return 0;
  }
  const byEntry = Map.groupBy(violations, (v) => v.entry.path);
  console.error(`\nlocal-only guard FAILED: ${violations.length} ${what} must not be committed.\n`);
  for (const [entryPath, items] of byEntry) {
    const paths = items.map((v) => v.path);
    console.error(`  ${entryPath}  (${paths.length} file${paths.length === 1 ? "" : "s"})`);
    for (const p of paths.slice(0, 5)) console.error(`      ${p}`);
    if (paths.length > 5) console.error(`      ... and ${paths.length - 5} more`);
  }
  const secretPaths = violations.filter((v) => SECRET_PATHS.includes(v.entry)).map((v) => v.path);
  const localPaths = [...byEntry.keys()].filter((p) => !SECRET_PATHS.some((s) => s.path === p));
  console.error(`
Nothing has been deleted from your working tree. To untrack these, keeping the
files on disk:

  git rm -r --cached -- ${[...localPaths, ...secretPaths].map((p) => JSON.stringify(p)).join(" ")}
`);
  if (secretPaths.length) {
    console.error(`.env.local files and "secrets" directories hold credentials and are never committed.
If a commit that holds one has been pushed, rotate every credential in it.
`);
  }
  if (localPaths.length) {
    console.error(`If a machine-local path is actually required, add it to "loadBearing" in
local-only-paths.json with the reason, and run: npm run local-only:write
`);
  }
  return 1;
}

const MODES = {
  staged: (manifest) =>
    report(
      findViolations(
        gitPaths(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]),
        manifest,
      ),
      "staged file(s)",
    ),
  tracked: (manifest) =>
    report(findViolations(gitPaths(["ls-files", "-z"]), manifest), "tracked file(s)"),
  classify: (manifest, argv) => {
    const paths = argv.slice(3);
    for (const p of paths) {
      const hit = classifyPath(p, manifest);
      console.log(`${hit ? "VIOLATION" : "clean    "}  ${p}${hit ? `  <- ${hit.path}` : ""}`);
    }
    return findViolations(paths, manifest).length ? 1 : 0;
  },
  write: (manifest) => {
    const gi = join(repoRoot, ".gitignore");
    writeFileSync(
      gi,
      spliceBlock(readFileSync(gi, "utf8"), renderGitignoreBlock(manifest), BEGIN, END),
    );
    console.log("wrote .gitignore managed block");
    return 0;
  },
  "verify-generated": (manifest) => {
    const gi = readFileSync(join(repoRoot, ".gitignore"), "utf8");
    const b = gi.indexOf(BEGIN);
    const e = gi.indexOf(END);
    if (b === -1 || e === -1) {
      console.error(
        "\nlocal-only guard FAILED: .gitignore has no managed block.\nRun: npm run local-only:write\n",
      );
      return 1;
    }
    if (gi.slice(b, e + END.length) !== renderGitignoreBlock(manifest)) {
      console.error(
        "\nlocal-only guard FAILED: the .gitignore managed block has drifted from\nlocal-only-paths.json. Run `npm run local-only:write` and commit the result.\n",
      );
      return 1;
    }
    console.log("local-only guard: .gitignore managed block matches local-only-paths.json");
    return 0;
  },
};

function main(argv) {
  const mode = argv[2] ?? "tracked";
  if (!Object.hasOwn(MODES, mode)) {
    console.error(
      `unknown mode "${mode}". Use: staged | tracked | classify | write | verify-generated`,
    );
    return 2;
  }
  return MODES[mode](loadManifest(), argv);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.exit(main(process.argv));
  } catch (err) {
    console.error(`\nlocal-only guard ERROR: ${err.message}\n`);
    process.exit(2);
  }
}
