import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SUPABASE_ROOT_CA } from "@/platform/database/supabase-root-ca";

import { branchConnectionOptions, withBranchDatabase } from "../../../scripts/branch-database.mjs";

const REF = "previewrefbbbbbbbbbb";
const OTHER_REF = "productionrefaaaaaaa";
const SECRET = "s3cret-p@ss";
const PASSWORD = encodeURIComponent(SECRET);
const POOLER = "aws-0-us-east-2.pooler.supabase.com";
const direct = `postgresql://postgres:${PASSWORD}@db.${REF}.supabase.co:5432/postgres`;
const pooler = `postgres://postgres.${REF}:${PASSWORD}@${POOLER}:6543/postgres?pgbouncer=true`;

const options = (url: string, extra = {}) =>
  branchConnectionOptions(REF, { SUPABASE_PREVIEW_BRANCH: "1", POSTGRES_URL: url, ...extra });

void describe("branchConnectionOptions", () => {
  void it("keeps prepared statements on the direct host and drops them on the pooler", () => {
    const { host, port, username, password, database, prepare } = options(direct);
    assert.deepEqual(
      { host, port, username, password, database, prepare },
      {
        host: `db.${REF}.supabase.co`,
        port: 5432,
        username: "postgres",
        password: SECRET,
        database: "postgres",
        prepare: true,
      },
    );
    // Transaction mode moves to session mode, which keeps one database session per connection.
    for (const port of ["6543", "5432"]) {
      const pooled = options(pooler.replace("6543", port));
      assert.deepEqual(
        [pooled.host, pooled.port, pooled.username, pooled.prepare],
        [POOLER, 5432, `postgres.${REF}`, false],
      );
    }
  });

  void it("verifies the server against Supabase's root whatever sslmode the URL asks for", () => {
    for (const query of ["", "?sslmode=require", "?sslmode=no-verify", "?sslmode=prefer"]) {
      assert.deepEqual(options(`${direct}${query}`).ssl, {
        rejectUnauthorized: true,
        ca: SUPABASE_ROOT_CA,
      });
    }
  });

  void it("falls back to POSTGRES_URL_NON_POOLING", () => {
    const { host } = options("", { POSTGRES_URL_NON_POOLING: direct });
    assert.equal(host, `db.${REF}.supabase.co`);
  });

  const onlyPreview = /^Database verification is Preview-Branch-only$/;
  const refusals: readonly (readonly [string, string, object, RegExp])[] = [
    ["no URL", "", {}, /^Missing required environment variable: POSTGRES_URL or/],
    ["a malformed URL", `postgres://postgres:${PASSWORD}@:x`, {}, /is not a valid URL$/],
    ["a malformed escape", "postgres://postgres:%zz@host/postgres", {}, /is not a valid URL$/],
    ["no Preview marker", direct, { SUPABASE_PREVIEW_BRANCH: undefined }, onlyPreview],
    ["a cleared Preview marker", pooler, { SUPABASE_PREVIEW_BRANCH: "0" }, onlyPreview],
    ["another project's direct host", direct.replace(REF, OTHER_REF), {}, onlyPreview],
    ["another project's pooler user", pooler.replace(REF, OTHER_REF), {}, onlyPreview],
    ["a pooler look-alike", pooler.replace(POOLER, `${POOLER}.example.test`), {}, onlyPreview],
    ["a direct-host look-alike", direct.replace("db.", "x.db."), {}, onlyPreview],
    [
      "a loopback host",
      `postgres://postgres.${REF}:${PASSWORD}@127.0.0.1/postgres`,
      {},
      onlyPreview,
    ],
    ["another protocol", direct.replace("postgresql:", "https:"), {}, onlyPreview],
    [
      "sslmode=disable on the direct host",
      `${direct}?sslmode=disable`,
      {},
      /may not turn TLS off$/,
    ],
    ["sslmode=disable on the pooler", `${pooler}&sslmode=disable`, {}, /may not turn TLS off$/],
  ];
  for (const [name, url, extra, message] of refusals) {
    void it(`refuses ${name} without naming the password`, () => {
      assert.throws(
        () => options(url, extra),
        (error) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, message);
          assert.equal(error.cause, undefined);
          const printed = `${error.stack}${JSON.stringify(error, Object.getOwnPropertyNames(error))}`;
          assert.ok(!printed.includes(SECRET) && !printed.includes(PASSWORD));
          return true;
        },
      );
    });
  }
});

void describe("withBranchDatabase", () => {
  void it("refuses a target before running anything", async () => {
    let ran = false;
    // The test process has no Preview marker or database URL.
    await assert.rejects(
      withBranchDatabase(REF, () => {
        ran = true;
      }),
      /Missing required environment variable|Preview-Branch-only/,
    );
    assert.equal(ran, false);
  });
});
