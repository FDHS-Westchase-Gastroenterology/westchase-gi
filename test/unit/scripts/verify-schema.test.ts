import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import { SUPABASE_ROOT_CA } from "@/platform/database/supabase-root-ca";

import { TABLES } from "../../../scripts/verify-schema.mjs";
import { CATALOG_ANSWERS } from "./verify-schema/catalog.mjs";

const SCRIPT = fileURLToPath(new URL("../../../scripts/verify-schema.mjs", import.meta.url));
const LINEAGE_SCRIPT = fileURLToPath(
  new URL("../../../scripts/verify-migration-lineage.mjs", import.meta.url),
);
const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const OUTBOUND = new URL("./verify-schema/outbound.mjs", import.meta.url).href;

const PRODUCTION_REF = "productionrefaaaaaaa";
const PREVIEW_REF = "previewrefbbbbbbbbbb";
const READ_ONLY_ENDPOINT = `https://api.supabase.com/v1/projects/${PRODUCTION_REF}/database/query/read-only`;

/** Everything the Production run needs. */
const PRODUCTION_ENV = {
  SUPABASE_PROJECT_REF_PROD: PRODUCTION_REF,
  SUPABASE_ACCESS_TOKEN: "fictional-access-token",
  PORTAL_PROD_ADMIN_EMAIL: "front.desk@example.test",
};

const PREVIEW_ENV = {
  SUPABASE_PREVIEW_BRANCH: "1",
  SUPABASE_BRANCH_PROJECT_REF: PREVIEW_REF,
  SUPABASE_PROJECT_REF: PREVIEW_REF,
  SUPABASE_PROJECT_REF_PROD: PRODUCTION_REF,
  NEXT_PUBLIC_SUPABASE_URL: `https://${PREVIEW_REF}.supabase.co`,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fictional-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "fictional-service-key",
  POSTGRES_URL: `postgres://postgres:fictional@db.${PREVIEW_REF}.supabase.co:5432/postgres`,
  PORTAL_SEED_ADMIN_EMAIL: "front.desk@example.test",
  PORTAL_SEED_ADMIN_PASSWORD: "fictional-password",
};

/** Production, with every credential a sign-in or a write would need within reach. */
const TEMPTING_PRODUCTION_ENV = {
  ...PREVIEW_ENV,
  ...PRODUCTION_ENV,
  SUPABASE_PREVIEW_BRANCH: "0",
  SUPABASE_URL_PROD: `https://${PRODUCTION_REF}.supabase.co`,
  SUPABASE_ANON_KEY_PROD: "fictional-production-public-key",
  SUPABASE_SERVICE_ROLE_KEY_PROD: "fictional-production-service-key",
  PORTAL_PROD_ADMIN_PASSWORD: "fictional-production-password",
};

const PREVIEW_ONLY_CHECKS = [
  "seed admin sign-in",
  `authenticated Data API denial across ${TABLES.length} portal tables`,
  "forced audit failure rolled back call-outcome request and event state",
  "staff request creation: one request, event and audit, exact replay, conflicting reuse rejected",
];

const attemptSchema = z.object({
  channel: z.string(),
  method: z.string().default(""),
  url: z.string().default(""),
  authorization: z.string().nullish(),
  body: z.string().default(""),
  query: z.string().default(""),
  rejectUnauthorized: z.boolean().optional(),
  ca: z.string().optional(),
});
const queryBodySchema = z.object({ query: z.string() });

type Environment = Readonly<Record<string, string | undefined>>;

const directories: string[] = [];
function emptyDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "verify-schema-"));
  directories.push(directory);
  return directory;
}
after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true });
});

const answersFile = join(emptyDirectory(), "answers.json");
writeFileSync(answersFile, JSON.stringify(CATALOG_ANSWERS));
/** This file starts some 40 processes. They share compiled code. */
const compileCache = emptyDirectory();

/** Runs the real command with only `env`, away from any `.env.local`, and no way to the network. */
async function verify(
  args: readonly string[],
  env: Environment,
  { cwd = emptyDirectory(), script = SCRIPT } = {},
) {
  const child = spawn(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", OUTBOUND, script, ...args],
    {
      cwd,
      env: {
        ...env,
        NODE_ENV: "test",
        NODE_COMPILE_CACHE: compileCache,
        VERIFY_SCHEMA_TEST_ANSWERS: answersFile,
      },
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    },
  );
  const attempts = child.stdio[3];
  assert.ok(child.stdout && child.stderr && attempts && "readable" in attempts);
  const [status, stdout, stderr, log] = await Promise.all([
    new Promise<number | null>((resolve) => {
      child.once("close", resolve);
    }),
    text(child.stdout),
    text(child.stderr),
    text(attempts),
  ]);
  return {
    status,
    stdout,
    stderr,
    attempts: log
      .split("\n")
      .filter(Boolean)
      .map((line) => attemptSchema.parse(JSON.parse(line))),
  };
}

/** Fails unless `sql` is one SELECT that names no write and calls no application function. */
function assertObservational(sql: string) {
  const code = sql.replaceAll(/'(?:[^']|'')*'/g, "''").toLowerCase();
  assert.match(code, /^\s*select\b[^;]*;?\s*$/, `not a single SELECT: ${sql}`);
  assert.doesNotMatch(
    code,
    /\b(?:insert|update|delete|merge|truncate|into|call|do|copy|grant|revoke|alter|create|drop|set_config|nextval|setval)\b/,
    `can write: ${sql}`,
  );
  assert.doesNotMatch(code, /\b(?:public|private)\.\w+\s*\(/, `calls the application: ${sql}`);
}

/** One plain Production run, shared by the tests that only read what it sent and printed. */
let plainProductionRun: ReturnType<typeof verify> | undefined;
async function verifyProduction() {
  plainProductionRun ??= verify(["--target", "prod"], PRODUCTION_ENV);
  return plainProductionRun;
}

void describe("verify-schema --target prod", { concurrency: 4 }, () => {
  void it("only sends SELECTs to the read-only endpoint, whatever credentials are present", async () => {
    const run = await verify(["--target", "prod"], TEMPTING_PRODUCTION_ENV);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.attempts.length > 30, "the catalog checks ran");
    for (const attempt of run.attempts) {
      assert.deepEqual(
        [attempt.channel, attempt.method, attempt.url, attempt.authorization],
        ["fetch", "POST", READ_ONLY_ENDPOINT, "Bearer fictional-access-token"],
      );
      assertObservational(queryBodySchema.parse(JSON.parse(attempt.body)).query);
    }
  });

  void it("needs no password, API key, project URL or database URL", async () => {
    const run = await verify(["--target=prod"], PRODUCTION_ENV);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^Verified prod admin rows: /m);
  });

  void it("reports each Preview-only check as not run, never as verified", async () => {
    const { stdout } = await verifyProduction();
    const lines = stdout.trimEnd().split("\n");
    for (const check of PREVIEW_ONLY_CHECKS) {
      assert.deepEqual(
        lines.filter((line) => line.includes(check)),
        [`Not run on prod, Preview only: ${check}`],
      );
    }
    assert.doesNotMatch(stdout, /Verified branch/);
  });

  void it("stops after one query when the session is not read-only", async () => {
    const run = await verify(["--target", "prod"], {
      ...PRODUCTION_ENV,
      VERIFY_SCHEMA_TEST_FAULT: "writable-session",
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /requires a read-only supabase_read_only_user session/);
    assert.equal(run.attempts.length, 1);
    assert.equal(run.stdout, "");
  });

  void it("exits unsuccessfully when the endpoint refuses the query", async () => {
    const run = await verify(["--target", "prod"], {
      ...PRODUCTION_ENV,
      VERIFY_SCHEMA_TEST_FAULT: "query-refused",
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /failed \(403\): Forbidden action/);
    assert.equal(run.attempts.length, 1, "no fallback to another endpoint");
  });
});

void describe("verify-schema --target branch", { concurrency: 4 }, () => {
  void it("keeps the sign-in, access-denial, rollback, staff-request and cleanup probes", async () => {
    const run = await verify(["--target", "branch"], PREVIEW_ENV);
    assert.equal(run.status, 0, run.stderr);

    const origin = `https://${PREVIEW_REF}.supabase.co`;
    const requests = run.attempts.filter((attempt) => attempt.channel === "fetch");
    assert.ok(requests.every((attempt) => attempt.url.startsWith(`${origin}/`)));
    const sent = (method: string, path: string) =>
      requests.filter(
        (attempt) => attempt.method === method && attempt.url.startsWith(`${origin}${path}`),
      ).length;
    assert.equal(sent("POST", "/auth/v1/token?grant_type=password"), 1);
    assert.equal(sent("POST", "/rest/v1/requests"), 1);
    assert.equal(sent("POST", "/rest/v1/rpc/portal_log_call_outcome"), 1);
    assert.equal(sent("POST", "/rest/v1/rpc/portal_create_staff_request"), 3);
    assert.equal(sent("DELETE", "/rest/v1/requests?id=eq."), 2);
    assert.deepEqual(
      requests
        .filter((attempt) => attempt.authorization === "Bearer fictional-user-token")
        .map((attempt) => attempt.url),
      TABLES.map((table) => `${origin}/rest/v1/${table}?select=*&limit=1`),
    );
    assert.equal(
      run.attempts.filter((attempt) => attempt.query.includes("delete from public.audit_log"))
        .length,
      1,
    );

    const lines = run.stdout.split("\n");
    for (const check of PREVIEW_ONLY_CHECKS) {
      assert.ok(lines.includes(`Verified branch ${check}`), check);
    }
    assert.doesNotMatch(run.stdout, /prod/);
  });

  void it("fails, cleans up and claims nothing when the rollback leaves state behind", async () => {
    const run = await verify(["--target", "branch"], {
      ...PREVIEW_ENV,
      VERIFY_SCHEMA_TEST_FAULT: "rollback-survives",
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /survived a forced audit failure/);
    assert.equal(run.attempts.findLast((attempt) => attempt.channel === "fetch")?.method, "DELETE");
    assertOneConnection(run, `db.${PREVIEW_REF}.supabase.co:5432`);
    assert.doesNotMatch(run.stdout, /forced audit failure|staff request creation/);
  });
});

type Run = Readonly<{ attempts: readonly Readonly<z.infer<typeof attemptSchema>>[] }>;
const through = (run: Run, channel: string) =>
  run.attempts.filter((attempt) => attempt.channel === channel);

/** Fails unless the run made one connection, to `address` over verified TLS, and closed it. */
function assertOneConnection(run: Run, address: string) {
  assert.deepEqual(
    through(run, "socket").map((attempt) => attempt.url),
    [address],
  );
  assert.deepEqual(
    through(run, "tls").map(({ url, rejectUnauthorized, ca }) => [url, rejectUnauthorized, ca]),
    [[address.replace(/:\d+$/, ""), true, SUPABASE_ROOT_CA]],
  );
  assert.equal(through(run, "close").length, 1, "the connection was left open");
}

void describe("the Preview Branch connection", { concurrency: 4 }, () => {
  const direct = `db.${PREVIEW_REF}.supabase.co:5432`;
  const poolerHost = "aws-0-us-east-2.pooler.supabase.com";
  const pooler = `${poolerHost}:5432`;
  const poolerUrl = `postgres://postgres.${PREVIEW_REF}:fictional@${poolerHost}:6543/postgres?pgbouncer=true`;

  for (const [name, url, address] of [
    ["the direct host", PREVIEW_ENV.POSTGRES_URL, direct],
    ["the pooler", poolerUrl, pooler],
  ] as const) {
    void it(`sends the same catalog SQL as Production over one verified connection to ${name}`, async () => {
      const [preview, production] = await Promise.all([
        verify(["--target", "branch"], { ...PREVIEW_ENV, POSTGRES_URL: url }),
        verifyProduction(),
      ]);
      assert.equal(preview.status, 0, preview.stderr);
      assertOneConnection(preview, address);
      const [connected, ...sent] = through(preview, "sql").map((attempt) => attempt.query);
      assert.equal(connected, "select 1;");
      assert.match(sent.pop() ?? "", /delete from public\.audit_log/);
      for (const query of sent) assertObservational(query);
      // Production adds the session check before the catalog and the admin rows after it.
      const observed = through(production, "fetch")
        .slice(1, -1)
        .map((attempt) => queryBodySchema.parse(JSON.parse(attempt.body)).query);
      assert.deepEqual(sent.toSorted(), observed.toSorted());
    });
  }

  for (const [fault, code] of [
    ["database-error", "42P01"],
    ["untrusted-certificate", "SELF_SIGNED_CERT_IN_CHAIN"],
  ] as const) {
    void it(`closes, exits and prints only the code after ${fault}`, async () => {
      const started = performance.now();
      const run = await verify(["--target", "branch"], {
        ...PREVIEW_ENV,
        VERIFY_SCHEMA_TEST_FAULT: fault,
      });
      assert.equal(run.status, 1);
      assert.equal(run.stderr, `Preview Branch database verification query failed (${code})\n`);
      assert.equal(run.stdout, "");
      assertOneConnection(run, direct);
      assert.ok(performance.now() - started < 10_000, "the process lingered after failing");
      assert.equal(through(run, "fetch").length, 0);
    });
  }

  void it("compares the migration lineage over one connection", async () => {
    const run = await verify(
      [],
      {
        ...PREVIEW_ENV,
        POSTGRES_URL: poolerUrl,
        DB_BRANCH: "portal/some-branch",
        DB_ROLE: "owner",
      },
      { cwd: REPOSITORY, script: LINEAGE_SCRIPT },
    );
    assert.equal(run.status, 0, run.stderr);
    assertOneConnection(run, pooler);
    assert.deepEqual(
      run.attempts.map((attempt) => attempt.channel),
      ["socket", "tls", "sql", "sql", "close"],
    );
  });
});

void describe("verify-schema on a failed catalog check", { concurrency: 4 }, () => {
  for (const [target, env] of [
    ["prod", PRODUCTION_ENV],
    ["branch", PREVIEW_ENV],
  ] as const) {
    void it(`exits unsuccessfully before any probe on ${target}`, async () => {
      const run = await verify(["--target", target], {
        ...env,
        VERIFY_SCHEMA_TEST_FAULT: "public-column-grant",
      });
      assert.equal(run.status, 1);
      assert.match(run.stderr, /A public API role can read columns of/);
      assert.doesNotMatch(run.stdout, /table ACLs|sign-in|Not run/);
      assert.ok(run.attempts.every((attempt) => !attempt.url.includes("/auth/")));
    });
  }
});

void describe("verify-schema target configuration", { concurrency: 4 }, () => {
  const usage = /^Usage: /;
  const conflict = /Conflicting target configuration/;
  const notPreview = /refused a non-branch or Production target/;
  const markedPreview = /refused a Preview Branch environment/;
  const prod = ["--target", "prod"];
  const branch = ["--target", "branch"];
  const refusals: readonly (readonly [string, readonly string[], Environment, RegExp])[] = [
    ["no target", [], TEMPTING_PRODUCTION_ENV, usage],
    ["a target without a value", ["--target"], TEMPTING_PRODUCTION_ENV, usage],
    ["an unknown target", ["--target", "production"], TEMPTING_PRODUCTION_ENV, usage],
    ["two targets", ["--target", "prod", "--target=branch"], PREVIEW_ENV, usage],
    ["an unknown option", [...branch, "--force"], PREVIEW_ENV, usage],
    [
      "prod with the Preview marker",
      prod,
      { ...TEMPTING_PRODUCTION_ENV, SUPABASE_PREVIEW_BRANCH: "1" },
      markedPreview,
    ],
    [
      "prod with a branch name as the Preview marker",
      prod,
      { ...PRODUCTION_ENV, SUPABASE_PREVIEW_BRANCH: "portal/some-branch" },
      markedPreview,
    ],
    [
      "prod whose reference is the Preview Branch",
      prod,
      { ...PRODUCTION_ENV, SUPABASE_BRANCH_PROJECT_REF: PRODUCTION_REF },
      conflict,
    ],
    [
      "prod with two Production references",
      prod,
      { ...PRODUCTION_ENV, SUPABASE_PROD_PROJECT_REF: PREVIEW_REF },
      conflict,
    ],
    [
      "prod with another project's URL",
      prod,
      { ...PRODUCTION_ENV, SUPABASE_PROD_URL: `https://${PREVIEW_REF}.supabase.co` },
      conflict,
    ],
    [
      "prod with a malformed reference",
      prod,
      { ...PRODUCTION_ENV, SUPABASE_PROJECT_REF_PROD: "../other" },
      /Invalid project reference/,
    ],
    [
      "prod with an address that could leave its SQL literal",
      prod,
      { ...PRODUCTION_ENV, PORTAL_PROD_ADMIN_EMAIL: "x'or'1@example.test" },
      /not a plain email address/,
    ],
    [
      "prod without an access token",
      prod,
      { ...PRODUCTION_ENV, SUPABASE_ACCESS_TOKEN: undefined },
      /Missing required environment variable: SUPABASE_ACCESS_TOKEN/,
    ],
    ["prod without configuration", prod, {}, /Missing required environment variable/],
    ["branch without configuration", branch, {}, /Missing required environment variable/],
    [
      "branch without the Preview marker",
      branch,
      { ...PREVIEW_ENV, SUPABASE_PREVIEW_BRANCH: undefined },
      notPreview,
    ],
    [
      "branch without a Production reference to rule out",
      branch,
      { ...PREVIEW_ENV, SUPABASE_PROJECT_REF_PROD: undefined },
      /Missing required environment variable: SUPABASE_PROD_PROJECT_REF/,
    ],
    [
      "branch pointed at Production",
      branch,
      {
        ...PREVIEW_ENV,
        SUPABASE_BRANCH_PROJECT_REF: PRODUCTION_REF,
        SUPABASE_PROJECT_REF: PRODUCTION_REF,
        NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co`,
      },
      notPreview,
    ],
    [
      "branch with the Production URL",
      branch,
      { ...PREVIEW_ENV, NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co` },
      notPreview,
    ],
    [
      "branch with URLs of two projects",
      branch,
      {
        ...PREVIEW_ENV,
        SUPABASE_URL: `https://${PREVIEW_REF}.supabase.co`,
        NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co`,
      },
      conflict,
    ],
    [
      "branch with two Preview references",
      branch,
      { ...PREVIEW_ENV, SUPABASE_PROJECT_REF: PRODUCTION_REF },
      conflict,
    ],
    [
      "branch with Production's database URL",
      branch,
      {
        ...PREVIEW_ENV,
        POSTGRES_URL: `postgres://postgres:fictional@db.${PRODUCTION_REF}.supabase.co:5432/postgres`,
      },
      /Preview-Branch-only/,
    ],
    [
      "branch with SUPABASE_URL_PROD pointed at the Preview Branch",
      branch,
      {
        ...PREVIEW_ENV,
        SUPABASE_URL_PROD: `https://${PREVIEW_REF}.supabase.co`,
      },
      conflict,
    ],
    [
      "branch with SUPABASE_PROD_URL pointed at the Preview Branch",
      branch,
      {
        ...PREVIEW_ENV,
        SUPABASE_PROD_URL: `https://${PREVIEW_REF}.supabase.co`,
      },
      conflict,
    ],
    [
      "branch with conflicting Production URL aliases",
      branch,
      {
        ...PREVIEW_ENV,
        SUPABASE_PROD_URL: `https://${PRODUCTION_REF}.supabase.co`,
        SUPABASE_URL_PROD: `https://${PREVIEW_REF}.supabase.co`,
      },
      conflict,
    ],
  ];
  for (const [name, args, env, message] of refusals) {
    void it(`refuses ${name} before any request`, async () => {
      const run = await verify(args, env);
      assert.equal(run.status, 1);
      assert.match(run.stderr, message);
      assert.deepEqual([run.attempts, run.stdout], [[], ""]);
    });
  }

  void it("refuses prod when .env.local carries the Preview marker, unless the command clears it", async () => {
    const cwd = emptyDirectory();
    writeFileSync(join(cwd, ".env.local"), "SUPABASE_PREVIEW_BRANCH=1\n");
    const [refused, cleared] = await Promise.all([
      verify(prod, PRODUCTION_ENV, { cwd }),
      verify(prod, { ...PRODUCTION_ENV, SUPABASE_PREVIEW_BRANCH: "0" }, { cwd }),
    ]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, markedPreview);
    assert.deepEqual(refused.attempts, []);
    assert.equal(cleared.status, 0, cleared.stderr);
  });

  void it("still verifies when started through a symlinked path", async () => {
    const script = join(emptyDirectory(), "verify-schema.mjs");
    symlinkSync(SCRIPT, script);
    const run = await verify(prod, PRODUCTION_ENV, { script });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^Verified prod admin rows: /m);
  });

  void it("allows branch verification when Production URL aliases match the Production reference", async () => {
    const run = await verify(branch, {
      ...PREVIEW_ENV,
      SUPABASE_PROD_URL: `https://${PRODUCTION_REF}.supabase.co`,
      SUPABASE_URL_PROD: `https://${PRODUCTION_REF}.supabase.co`,
    });
    assert.equal(run.status, 0, run.stderr);
  });
});
