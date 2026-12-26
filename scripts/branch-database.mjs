// oxlint-disable-next-line no-restricted-imports -- plain `node` cannot load @/platform/database/client, and catalog checks run as the database owner, not service_role
import postgres from "postgres";

import { SUPABASE_ROOT_CA } from "../src/platform/database/supabase-root-ca.ts";
import { previewDatabase } from "./fixtures/targets.mjs";

/** The SQLSTATE or driver code of a failure, the only part of it that is safe to print. */
function failureCode(error) {
  return /^[A-Z0-9_]+$/.test(error?.code ?? "") ? ` (${error.code})` : "";
}

/**
 * The postgres.js options for the hosted Preview Branch `ref`, from the URL `previewDatabase`
 * accepts. The server must present a certificate that chains to Supabase's root, whatever
 * `sslmode` the URL asks for. The pooler gets no prepared statements, as in
 * `src/platform/database/connection.ts`. These scripts send many queries down one connection without waiting,
 * so one database session has to answer all of them.
 *
 * @param {string} ref
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function branchConnectionOptions(ref, env = process.env) {
  const { url, username, password, database, pooler } = previewDatabase(ref, env);
  return {
    host: url.hostname,
    port: url.port === "" ? 5432 : Number(url.port),
    database,
    username,
    password,
    ssl: { rejectUnauthorized: true, ca: SUPABASE_ROOT_CA },
    prepare: !pooler,
    fetch_types: false,
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
  };
}

/** Replaces a driver error, which carries the query and connection details, with its code. */
function safeFailure(error) {
  return new Error(`Preview Branch database verification query failed${failureCode(error)}`);
}

/**
 * Runs `work` with a function that sends one SQL statement to the Preview Branch and returns its
 * rows. Every call shares one connection, which is closed before this settles, whether `work`
 * succeeded or not, so the process can exit.
 *
 * postgres.js reconnects for a query that is still queued when its pool closes, and that late
 * connection holds the process open. So one statement makes the connection before others can queue,
 * and the pool closes only once every query sent has settled.
 */
export async function withBranchDatabase(ref, work) {
  const sql = postgres(branchConnectionOptions(ref));
  const sent = [];
  function queryDatabase(query) {
    const rows = sql.unsafe(query).catch((error) => {
      throw safeFailure(error);
    });
    sent.push(rows);
    return rows;
  }

  try {
    await queryDatabase("select 1;");
    return await work(queryDatabase);
  } finally {
    await Promise.allSettled(sent);
    await sql.end({ timeout: 5 });
  }
}
