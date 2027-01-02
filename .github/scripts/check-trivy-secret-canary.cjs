"use strict";

/* oxlint-disable typescript/no-require-imports -- the workflows run this CommonJS script with plain node. */

/**
 * Proves that the Trivy secret scan reports every key format it is relied on for,
 * in every kind of path, and stays quiet on code that only names a prefix.
 * ci.yml and container-image.yml both run it after a Trivy scan, which puts Trivy
 * on the PATH. The rules come from TRIVY_SECRET_CONFIG, as in the scans.
 *
 * Every planted key is assembled at run time, so this file holds none.
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PEM_KEY_TYPES = ["", "RSA ", "EC ", "OPENSSH "];
// Trivy's own rule lacks ABIA and ACCA, and finds A3T only beside another prefix.
const AWS_KEY_ID_PREFIXES = ["AKIA", "ASIA", "ABIA", "ACCA", "A3TX"];

const pem = (type) =>
  [
    `-----BEGIN ${type}PRIVATE KEY-----`,
    "F".repeat(64),
    `-----END ${type}PRIVATE KEY-----`,
    "",
  ].join("\n");
// The settings whose values are random, so that only the name tells what they are.
const PORTAL_KEYS = [
  "SESSION_ENCRYPTION_KEY",
  "SETUP_ENCRYPTION_RETIRED_KEYS",
  "INTAKE_SUBMISSION_KEY",
  "RATE_LIMIT_HMAC_KEY",
  "WORKFLOW_COMMAND_HMAC_LEGACY_KEY",
];
const slug = (type) => type.trim().toLowerCase() || "generic";
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** One file per planted key, with the rule that has to report it. */
function plantedFixtures() {
  const supabaseSecretKey = `sb_secret_${"A".repeat(22)}_${"B".repeat(8)}`;
  const awsKeyId = (prefix) => `${prefix}${"Q".repeat(16)}`;
  const jwt = [
    base64url({ alg: "HS256", typ: "JWT" }),
    base64url({ role: "service_role", iss: "planted" }),
    "S".repeat(43),
  ].join(".");

  const keys = [
    ["supabase-secret-key", "supabase-secret-key", supabaseSecretKey],
    ["supabase-access-token", "supabase-access-token", `sbp_${"c".repeat(40)}`],
    [
      "vercel-blob-read-write-token",
      "vercel-blob-read-write-token",
      `vercel_blob_rw_${"V".repeat(16)}_${"W".repeat(30)}`,
    ],
    ["resend-current", "resend-api-key", `re_${"D".repeat(8)}_${"E".repeat(24)}`],
    ["resend-legacy", "resend-api-key", `re_${"D".repeat(16)}`],
    ["aws-builtin", "aws-access-key-id", awsKeyId("AKIA")],
    ["aws-session", "aws-session-token", `${btoa("!\n\torigin")}${"K".repeat(200)}==`],
    ["github-classic", "github-pat", `ghp_${"H".repeat(36)}`],
    ["github-oauth", "github-oauth", `gho_${"H".repeat(36)}`],
    ["github-user", "github-app-token", `ghu_${"H".repeat(36)}`],
    ["github-server", "github-app-token", `ghs_${"H".repeat(36)}`],
    ["github-refresh", "github-refresh-token", `ghr_${"H".repeat(76)}`],
    [
      "github-fine-grained",
      "github-fine-grained-pat",
      `github_pat_${"H".repeat(22)}_${"J".repeat(59)}`,
    ],
    ["jwt", "jwt-token", jwt],
    ...PEM_KEY_TYPES.map((type) => [
      `base64-pem-${slug(type)}`,
      "base64-private-key",
      Buffer.from(pem(type)).toString("base64"),
    ]),
  ].map(([name, rule, key]) => ({
    file: `src/${name}.env`,
    rule,
    content: `PLANTED_KEY=${key}\n`,
  }));

  // These rules read the name before the value.
  const medplumSecret = "0a".repeat(32);
  const portalKey = `${"L".repeat(43)}=`;
  const named = [
    ["medplum-setting", "medplum-client-secret", `MEDPLUM_REQUESTS_CLIENT_SECRET=${medplumSecret}`],
    ["medplum-form", "medplum-client-secret", `client_secret=${medplumSecret}&scope=openid`],
    ["medplum-json", "medplum-client-secret", `{ "clientSecret": "${medplumSecret}" }`],
    ...PORTAL_KEYS.map((name) => [
      `portal-${name.toLowerCase().replaceAll("_", "-")}`,
      "portal-key",
      `${name}=${portalKey}`,
    ]),
    // Trivy's own rule.
    ["aws-secret", "aws-secret-access-key", `AWS_SECRET_ACCESS_KEY=${"M".repeat(40)}`],
  ].map(([name, rule, line]) => ({ file: `src/${name}.txt`, rule, content: `${line}\n` }));

  return [
    ...keys,
    ...named,
    // Followed by code, where Trivy's own rule wants whitespace.
    ...AWS_KEY_ID_PREFIXES.map((prefix) => ({
      file: `src/aws-${prefix.toLowerCase()}.js`,
      rule: "aws-access-key-id-extended",
      content: `connect("${awsKeyId(prefix)}");\n`,
    })),
    ...PEM_KEY_TYPES.map((type) => ({
      file: `src/pem-${slug(type)}.txt`,
      rule: "private-key",
      content: pem(type),
    })),
    // Paths that Trivy's default allow rules would skip.
    ...[
      ".env.example",
      "test/unit/planted.test.ts",
      "docs/planted.md",
      "src/vendor/planted.js",
      "src/locales/planted.js",
    ].map((file) => ({
      file,
      rule: "medplum-client-secret",
      content: `MEDPLUM_REQUESTS_CLIENT_SECRET=${medplumSecret}\n`,
    })),
  ];
}

/** Code that names key prefixes and similar identifiers but holds no key. */
function cleanFixtures() {
  return [
    {
      file: "src/prefixes.js",
      content: [
        'const PREFIXES = ["sb_secret_", "sbp_", "re_", "AKIA", "ghp_", "github_pat_"];',
        'const isSecretKey = (key) => key.startsWith("sb_secret_");',
        "const re_render_component_state = () => {};",
        'const clientSecret = requiredSetting("MEDPLUM_REQUESTS_CLIENT_SECRET");',
        `const SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64");`,
        `const digest = "${"0a".repeat(32)}";`,
        "const pre_re_abcdefghijklmnopqrstuvwxyz = 1;",
        "",
      ].join("\n"),
    },
    {
      file: ".env.example",
      content:
        "MEDPLUM_REQUESTS_CLIENT_SECRET=\nSESSION_ENCRYPTION_KEY=32-random-bytes-in-base64\n",
    },
  ];
}

function writeFixtures(directory, fixtures) {
  for (const { file, content } of fixtures) {
    const target = path.join(directory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

/** `file: rule` for each finding in a Trivy JSON report. */
function reported(report) {
  return new Set(
    (report.Results ?? []).flatMap(({ Target, Secrets }) =>
      (Secrets ?? []).map(({ RuleID }) => `${Target}: ${RuleID}`),
    ),
  );
}

/** Runs Trivy as the workflow scans do. Its cache stays in the work directory. */
function trivyScan(directory, workDirectory) {
  const output = path.join(workDirectory, `${path.basename(directory)}.json`);
  const { error, status } = spawnSync(
    "trivy",
    [
      "fs",
      ...["--scanners", "secret", "--exit-code", "1", "--format", "json"],
      ...["--cache-dir", path.join(workDirectory, "cache"), "--output", output],
      directory,
    ],
    { stdio: "inherit" },
  );
  if (error) throw error;
  // Trivy also exits 1 when it fails to run; then there is no report to read.
  if (!fs.existsSync(output)) throw new Error(`Trivy exited ${status} without a report`);
  return { status, report: JSON.parse(fs.readFileSync(output, "utf8")) };
}

/** Returns what went wrong, one line each; empty when the scan is sound. */
function checkCanary({ scan = trivyScan, log = console.log } = {}) {
  const work = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), "secret-canary-"));
  try {
    const problems = [];
    const planted = plantedFixtures();
    writeFixtures(path.join(work, "planted"), planted);
    writeFixtures(path.join(work, "clean"), cleanFixtures());

    const plantedScan = scan(path.join(work, "planted"), work);
    if (plantedScan.status !== 1) {
      problems.push(`the scan of planted keys exited ${plantedScan.status}, expected 1`);
    }
    const found = reported(plantedScan.report);
    for (const { file, rule } of planted) {
      if (found.has(`${file}: ${rule}`)) log(`reported  ${rule}  ${file}`);
      else problems.push(`${rule} did not report the key planted in ${file}`);
    }

    const cleanScan = scan(path.join(work, "clean"), work);
    const falsePositives = [...reported(cleanScan.report)];
    if (cleanScan.status !== 0 || falsePositives.length > 0) {
      problems.push(
        `the clean files exited ${cleanScan.status} with: ${falsePositives.join(", ") || "no findings"}`,
      );
    } else {
      log("clean     files that only name key prefixes: exit 0, no findings");
    }

    if (problems.length === 0) {
      const rules = new Set(planted.map(({ rule }) => rule));
      log(`secret canary passed: ${planted.length} planted keys reported by ${rules.size} rules`);
    }
    return problems;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const problems = checkCanary();
  for (const problem of problems) console.error(`::error::${problem}`);
  process.exitCode = problems.length > 0 ? 1 : 0;
}

module.exports = { checkCanary, cleanFixtures, plantedFixtures };
