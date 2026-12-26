import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { trunkWithSameBuild } from "../../../scripts/build-scope.mjs";

const TRUNK = "trunk";
let repo = "";

function git(...args: string[]): void {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@mock.com"];
  const options = { cwd: repo, stdio: "ignore" } as const;
  execFileSync("git", [...identity, "-c", "core.hooksPath=/dev/null", ...args], options);
}

function write(file: string): void {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), `${file}\n`);
}

function commit(...files: string[]): void {
  files.forEach(write);
  git("add", "--all");
  git("commit", "--quiet", "--message", "change");
}

const verdict = (): string | null => trunkWithSameBuild(repo, ["gone", TRUNK]);

void describe("the build gate's scope", () => {
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "build-scope-"));
    git("init", "--quiet");
    commit("src/page.tsx", "README.md");
    git("branch", TRUNK);
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  void it("does not build for documentation and workflow files, committed or not", () => {
    commit("docs/guide.md", ".github/workflows/ci.yml");
    write("README.md");
    write("AGENTS.md");
    assert.equal(verdict(), TRUNK);
  });

  void it("builds for a source change, however it sits in the checkout", () => {
    commit("docs/guide.md");
    write("src/new.ts");
    assert.equal(verdict(), null, "untracked");
    git("add", "--all");
    assert.equal(verdict(), null, "staged");
    git("commit", "--quiet", "--message", "source");
    assert.equal(verdict(), null, "committed");
  });

  void it("builds when a source file is deleted or moved into docs", () => {
    renameSync(join(repo, "src/page.tsx"), join(repo, "docs.md"));
    git("add", "--all");
    assert.equal(verdict(), null);
  });

  void it("builds for Markdown under src and TypeScript under docs", () => {
    commit("src/content.md");
    assert.equal(verdict(), null);
    git("reset", "--quiet", "--hard", TRUNK);
    commit("docs/example.ts");
    assert.equal(verdict(), null);
  });

  void it("builds an unchanged trunk, and whenever git cannot tell", () => {
    assert.equal(verdict(), null, "unchanged");
    commit("docs/guide.md");
    assert.equal(trunkWithSameBuild(repo, ["gone"]), null, "no trunk");
    assert.equal(trunkWithSameBuild(tmpdir(), [TRUNK]), null, "no repository");
  });
});
