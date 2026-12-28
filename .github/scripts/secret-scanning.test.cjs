"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkCanary, cleanFixtures, plantedFixtures } = require("./check-trivy-secret-canary.cjs");

const ROOT = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const CONFIG = ".github/trivy-secret.yaml";
const CANARY = ".github/scripts/check-trivy-secret-canary.cjs";
const config = read(CONFIG);

/** The custom rules, with Go's named-group syntax rewritten for JavaScript. */
const customRules = new Map(
  [...config.matchAll(/^ {2}- id: (\S+)\n[\s\S]*?^ {4}regex: (".*")$/gmu)].map(([, id, regex]) => [
    id,
    new RegExp(JSON.parse(regex).replaceAll("(?P<", "(?<"), "u"),
  ]),
);

const stepsOf = (workflow) =>
  workflow
    .split(/^ {4}steps:\n/mu)[1]
    .split(/^ {6}- /mu)
    .slice(1);

test("the rule file holds every custom rule", () => {
  assert.deepEqual(
    [...customRules.keys()],
    [
      "medplum-client-secret",
      "portal-key",
      "supabase-secret-key",
      "supabase-access-token",
      "resend-api-key",
      "aws-access-key-id-extended",
      "aws-session-token",
      "base64-private-key",
    ],
  );
  assert.doesNotMatch(config, /verify-no-|disable-rules|enable-builtin-rules|^allow-rules/mu);
});

test("each custom rule has a planted key, matches it and ignores the clean files", () => {
  const planted = plantedFixtures();
  for (const [id, regex] of customRules) {
    const own = planted.filter(({ rule }) => rule === id);
    assert.ok(own.length > 0, id);
    for (const { file, content } of own) assert.match(content, regex, file);
    for (const { file, content } of cleanFixtures()) assert.doesNotMatch(content, regex, file);
  }
});

test("every key format the repository relies on is planted", () => {
  const files = plantedFixtures().map(({ file, rule }) => `${rule} ${file}`);
  assert.equal(new Set(files).size, files.length);
  const count = (rule) => files.filter((entry) => entry.startsWith(`${rule} `)).length;
  // Three spellings, and the paths that Trivy would skip.
  assert.equal(count("medplum-client-secret"), 8);
  assert.equal(count("portal-key"), 5);
  assert.equal(count("resend-api-key"), 2);
  assert.equal(count("aws-access-key-id-extended"), 5);
  assert.equal(count("base64-private-key"), 4);
  assert.equal(count("private-key"), 4);
  for (const rule of [
    "aws-access-key-id",
    "aws-secret-access-key",
    "aws-session-token",
    "github-pat",
    "github-oauth",
    "github-app-token",
    "github-refresh-token",
    "github-fine-grained-pat",
    "jwt-token",
  ]) {
    assert.ok(count(rule) > 0, rule);
  }
});

test("no planted key is committed", () => {
  for (const file of [CONFIG, CANARY, ".github/scripts/secret-scanning.test.cjs"]) {
    for (const [id, regex] of customRules) assert.doesNotMatch(read(file), regex, `${file}: ${id}`);
  }
});

/** Stands in for Trivy: reports every planted key unless `drop` says otherwise. */
function fakeScan({ drop = () => false, clean = [], plantedStatus = 1 } = {}) {
  return (directory) => {
    const isClean = path.basename(directory) === "clean";
    const findings = isClean ? clean : plantedFixtures().filter((fixture) => !drop(fixture));
    for (const { file } of findings) assert.ok(fs.existsSync(path.join(directory, file)), file);
    return {
      status: isClean ? Number(findings.length > 0) : plantedStatus,
      report: {
        Results: findings.map(({ file, rule }) => ({ Target: file, Secrets: [{ RuleID: rule }] })),
      },
    };
  };
}

test("the canary passes only when every key is reported and the clean files are not", () => {
  const problems = (options) => checkCanary({ scan: fakeScan(options), log: () => {} });
  assert.deepEqual(problems(), []);

  // One missed shape fails even though the same rule reported another.
  const missed = problems({ drop: ({ file }) => file === "src/resend-legacy.env" });
  assert.equal(missed.length, 1);
  assert.match(missed[0], /resend-api-key .*resend-legacy/u);

  assert.match(problems({ plantedStatus: 0 })[0], /exited 0, expected 1/u);
  const [noisy] = problems({ clean: [{ file: "src/prefixes.js", rule: "resend-api-key" }] });
  assert.match(noisy, /src\/prefixes\.js: resend-api-key/u);
});

test("the canary prints rule names but no planted key", () => {
  const lines = [];
  checkCanary({ scan: fakeScan(), log: (line) => lines.push(line) });
  const output = lines.join("\n");
  for (const { rule } of plantedFixtures()) assert.ok(output.includes(rule), rule);
  for (const regex of customRules.values()) assert.doesNotMatch(output, regex);
});

for (const file of [".github/workflows/ci.yml", ".github/workflows/container-image.yml"]) {
  test(`${file} scans with the shared rules, then runs the shared canary`, () => {
    const workflow = read(file);
    const steps = stepsOf(workflow);
    const scan = steps.findIndex(
      (step) => /^ {10}scanners: secret$/mu.test(step) || /--scanners secret\b/u.test(step),
    );
    const canary = steps.findIndex((step) => step.includes(`run: node ${CANARY}\n`));
    assert.notEqual(scan, -1);
    assert.equal(canary, scan + 1);
    for (const step of [steps[scan], steps[canary]]) {
      assert.match(step, /^ {10}TRIVY_SECRET_CONFIG: \.github\/trivy-secret\.yaml$/mu);
      assert.doesNotMatch(step, /continue-on-error/u);
    }
    if (steps[scan].includes("aquasecurity/trivy-action@")) {
      assert.match(steps[scan], /^ {10}exit-code: "1"$/mu);
      for (const step of steps.filter((text) => text.includes("aquasecurity/trivy-action@"))) {
        assert.match(step, /^ {10}cache-dir: \$\{\{ runner\.temp \}\}\//mu);
      }
    } else {
      assert.match(workflow, /uses: aquasecurity\/setup-trivy@[0-9a-f]{40}\b/u);
      const secretCall = steps[scan].match(
        /start secret "[^"]+" trivy image[\s\S]*?--exit-code 1/u,
      );
      assert.ok(secretCall, "expected a trivy secret scan command with --exit-code 1");
      assert.doesNotMatch(secretCall[0], /--severity/u);
      assert.match(secretCall[0], /--cache-dir "\$RUNNER_TEMP\//u);
    }
    assert.doesNotMatch(workflow, /\$\{\{[^}]*\bsecrets\b/u);
    assert.doesNotMatch(workflow, /^\s+[\w-]+: write$/mu);
  });
}

const BLOCKED = [
  ".env.local",
  "sub/.env.local",
  "src/.env.local",
  "secrets",
  "secrets/foo",
  "a/secrets/b",
  "src/platform/secrets/key.ts",
  "secrets/clé.txt",
];
const ALLOWED = [
  ".env.example",
  "sub/.env.example",
  ".env.local.example",
  ".github/trivy-secret.yaml",
  ".github/scripts/check-trivy-secret-canary.cjs",
  "src/secret-canary/file.ts",
  "src/secrets.ts",
  "src/my-secrets/file.ts",
];

test("the path guard classifies secret stores at any depth", async () => {
  const { classifyPath, loadManifest } = await import("../../scripts/check-local-only.mjs");
  const manifest = loadManifest();
  for (const file of BLOCKED) assert.notEqual(classifyPath(file, manifest), null, file);
  for (const file of ALLOWED) assert.equal(classifyPath(file, manifest), null, file);
});

test("the path guard fails on staged and tracked secret stores", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "path-guard-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  // Git sets GIT_* variables inside a hook; they would point back at this repository.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const run = (command, ...args) =>
    spawnSync(command, args, { cwd: fs.realpathSync(repo), encoding: "utf8", env });
  const git = (...args) => assert.equal(run("git", ...args).status, 0, args.join(" "));
  const guard = (mode) => run(process.execPath, path.join(fs.realpathSync(repo), GUARD), mode);
  const add = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
    git("add", "--force", "--", file);
  };
  const GUARD = "scripts/check-local-only.mjs";

  git("init", "--quiet");
  for (const file of [GUARD, "local-only-paths.json", ".gitignore"]) add(file, read(file));
  for (const file of ALLOWED) add(file, "fixture\n");
  for (const mode of ["staged", "tracked", "verify-generated"]) {
    const { status, stderr } = guard(mode);
    assert.equal(status, 0, `${mode}: ${stderr}`);
  }

  // `secrets` cannot be a file and a directory in one tree.
  for (const file of BLOCKED.filter((name) => name !== "secrets")) {
    add(file, "fixture\n");
    for (const mode of ["staged", "tracked"]) {
      const { status, stderr } = guard(mode);
      assert.equal(status, 1, `${mode}: ${file}`);
      assert.ok(stderr.includes(file), stderr);
    }
    git("rm", "--cached", "--quiet", "--", file);
  }
});
