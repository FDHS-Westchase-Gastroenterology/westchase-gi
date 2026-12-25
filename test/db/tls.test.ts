import assert from "node:assert/strict";
import { resolve4, resolveCname } from "node:dns/promises";
import { after, before, describe, it } from "node:test";

import postgres from "postgres";

import { openDatabase } from "@/platform/database/client";
import type { Database } from "@/platform/database/client";
import { connectionSettings } from "@/platform/database/connection";
import { SUPABASE_ROOT_CA } from "@/platform/database/supabase-root-ca";

import { databaseTarget } from "./target";

/* Connects to the Supavisor pooler in POSTGRES_URL, read-only (`select 1`), and is skipped for a
   loopback database, which has no pooler. */
const { postgresUrl } = databaseTarget(process.env);
const pooler = new URL(postgresUrl).hostname.endsWith(".pooler.supabase.com");

/** The same pooler under a name its certificate does not carry: its load balancer's own. */
async function unnamedHost(hostname: string): Promise<string> {
  try {
    const alias = (await resolveCname(hostname)).at(0);
    if (alias !== undefined) return alias;
  } catch {
    // No CNAME here; fall back to the address.
  }
  const address = (await resolve4(hostname)).at(0);
  if (address === undefined) throw new Error(`${hostname} has no address`);
  return address;
}

void describe("TLS to the pooler", { skip: !pooler }, () => {
  let db: Database;

  before(() => {
    db = openDatabase(postgresUrl, undefined);
  });

  after(async () => {
    await db.close();
  });

  void it("verifies the pooler's certificate against the pinned root", async (t) => {
    const settings = connectionSettings(postgresUrl, undefined);
    assert.deepEqual(settings.ssl, { rejectUnauthorized: true, ca: SUPABASE_ROOT_CA });
    const rows = await db.transaction(async (sql) => sql.unsafe("select 1 as one"));
    assert.deepEqual([...rows], [{ one: 1 }]);
    t.diagnostic(`${settings.host}:${settings.port} verified against Supabase Root 2021 CA`);
  });

  void it("cannot verify it against the operating system's roots alone", async (t) => {
    const settings = connectionSettings(postgresUrl, undefined);
    const systemRoots = postgres({ ...settings, ssl: { rejectUnauthorized: true } });
    try {
      await assert.rejects(systemRoots.unsafe("select 1"), { code: "SELF_SIGNED_CERT_IN_CHAIN" });
      t.diagnostic("system roots only: SELF_SIGNED_CERT_IN_CHAIN");
    } finally {
      await systemRoots.end();
    }
  });

  void it("refuses the same server under a name its certificate does not carry", async (t) => {
    const url = new URL(postgresUrl);
    url.hostname = await unnamedHost(url.hostname);
    const mismatched = openDatabase(url.toString(), undefined);
    try {
      await assert.rejects(
        mismatched.transaction(async (sql) => sql.unsafe("select 1")),
        { code: "ERR_TLS_CERT_ALTNAME_INVALID" },
      );
      t.diagnostic(`${url.hostname}:${url.port}: ERR_TLS_CERT_ALTNAME_INVALID`);
    } finally {
      await mismatched.close();
    }
  });
});
