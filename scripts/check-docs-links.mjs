#!/usr/bin/env node
/**
 * Validates relative file links and Markdown heading anchors across all tracked Markdown files.
 *
 *   npm run docs:check
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

import { repoRoot } from "./port-holder.mjs";

const headingCache = new Map();

function trackedMarkdownFiles() {
  const result = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.md"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr.trim()}`);
  return [
    ...new Set(
      result.stdout.split("\0").filter((file) => file !== "" && existsSync(join(repoRoot, file))),
    ),
  ];
}

function* unfencedLines(relPath) {
  let inFence = false;
  const lines = readFileSync(join(repoRoot, relPath), "utf8").split("\n");
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    else if (!inFence) yield [idx + 1, line];
  }
}

const slugifyHeading = (raw) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");

function headingsFor(relPath) {
  const cached = headingCache.get(relPath);
  if (cached !== undefined) return cached;
  const slugs = new Set();
  const counts = new Map();
  for (const [, line] of unfencedLines(relPath)) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match === null) continue;
    const base = slugifyHeading(match[1]);
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  headingCache.set(relPath, slugs);
  return slugs;
}

function checkFile(file) {
  const problems = [];
  for (const [lineNo, line] of unfencedLines(file)) {
    const clean = line.replace(/`[^`]*`/g, "");
    for (const match of clean.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const rawTarget = match[1].replace(/^<|>$/g, "");
      if (/^(https?:|mailto:|tel:|file:|data:)/i.test(rawTarget)) continue;

      const hashIndex = rawTarget.indexOf("#");
      const rawPath = hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
      const fragment = hashIndex === -1 ? "" : rawTarget.slice(hashIndex + 1);
      const decodedPath = rawPath === "" ? "" : decodeURIComponent(rawPath);
      const targetRel =
        decodedPath === "" ? file : normalize(join(dirname(file), decodedPath)).replace(/\\/g, "/");

      if (!existsSync(join(repoRoot, targetRel))) {
        problems.push(`${file}:${lineNo}  broken link "${rawTarget}" (missing ${targetRel})`);
        continue;
      }
      if (
        fragment !== "" &&
        targetRel.endsWith(".md") &&
        !headingsFor(targetRel).has(fragment.toLowerCase())
      ) {
        problems.push(`${file}:${lineNo}  missing anchor "#${fragment}" in ${targetRel}`);
      }
    }
  }
  return problems;
}

const files = trackedMarkdownFiles();
const problems = files.flatMap(checkFile);
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  console.error(`\ndocs-links: ${problems.length} broken link(s) across ${files.length} file(s)`);
  process.exit(1);
}
console.log(`docs-links: clean (${files.length} Markdown file(s))`);
