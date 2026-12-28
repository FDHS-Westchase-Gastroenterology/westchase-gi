import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { openPasses } from "../../../scripts/gate-passes.mjs";

const gate = { name: "lint", command: "lint", args: ["--all"] };
const codeGate = { ...gate, name: "code", reads: (file: string) => !file.endsWith(".md") };

void describe("gate passes", () => {
  let repo = "";
  const write = (file: string, content: string) => {
    writeFileSync(join(repo, file), content);
  };
  const passed = (candidate = gate, env = {}) => openPasses(repo, env).passedAt(candidate) !== null;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "gate-passes-"));
    execFileSync("git", ["init", "--quiet"], { cwd: repo });
    write(".gitignore", ".env.local\nnode_modules\n");
    write("a.ts", "1");
    write("notes.md", "1");
    openPasses(repo, {}).record([gate, codeGate]);
  });
  afterEach(() => {
    rmSync(repo, { recursive: true });
  });

  void it("remembers a pass until an input changes, and again once it is restored", () => {
    assert.equal(passed(), true);
    write("a.ts", "2");
    assert.equal(passed(), false);
    write("a.ts", "1");
    assert.equal(passed(), true);
  });

  void it("runs again for a new, removed or newly executable file", () => {
    write("b.ts", "1");
    assert.equal(passed(), false);
    rmSync(join(repo, "b.ts"));
    chmodSync(join(repo, "a.ts"), 0o755);
    assert.equal(passed(), false);
    rmSync(join(repo, "a.ts"));
    assert.equal(passed(), false);
  });

  void it("runs again when the ignored inputs or the environment change", () => {
    assert.equal(passed(gate, { TERM_SESSION_ID: "2" }), true);
    for (const name of ["MEDPLUM_BASE_URL", "WORKFLOW_COMMAND_HMAC_KEY", "WGI_SESSIONS_TABLE"]) {
      assert.equal(passed(gate, { [name]: "other" }), false, name);
    }
    write(".env.local", "A=1");
    assert.equal(passed(), false);
    rmSync(join(repo, ".env.local"));
    mkdirSync(join(repo, "node_modules"));
    write("node_modules/.package-lock.json", "{}");
    assert.equal(passed(), false);
  });

  void it("runs again when the command changes", () => {
    assert.equal(passed({ ...gate, args: [] }), false);
  });

  void it("looks past only the files a gate does not read", () => {
    write("notes.md", "2");
    assert.equal(passed(codeGate), true);
    assert.equal(passed(gate), false);
  });

  void it("records nothing when an input changed while the gate ran", () => {
    write("a.ts", "2");
    const passes = openPasses(repo, {});
    write("a.ts", "3");
    passes.record([gate]);
    assert.equal(passed(), false);
    write("a.ts", "2");
    assert.equal(passed(), false);
  });

  void it("runs everything outside a repository", () => {
    rmSync(join(repo, ".git"), { recursive: true });
    const passes = openPasses(repo, {});
    passes.record([gate]);
    assert.equal(passes.passedAt(gate), null);
  });
});
