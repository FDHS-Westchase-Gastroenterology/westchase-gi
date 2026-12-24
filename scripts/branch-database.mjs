// oxlint-disable-next-line no-restricted-imports -- plain `node` cannot load @/lib/db/client, and catalog checks run as the database owner, not service_role
import postgres from "postgres";

import { SUPABASE_ROOT_CA } from "../src/lib/db/supabase-root-ca.ts";

/** The SQLSTATE or driver code of a failure, the only part of it that is safe to print. */
function failureCode(error) {
  return /^[A-Z0-9_]+$/.test(error?.code ?? "") ? ` (${error.code})` : "";
}

/** Reads the URL without letting Node's parse error, which keeps the password, escape. */
function parseDatabaseUrl(value) {
  try {
    const url = new URL(value);
    return {
      url,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)) || "postgres",
    };
  } catch {
    throw new Error("The Preview Branch database URL is not a valid URL");
  }
}

/**
 * The postgres.js options for the hosted Preview Branch `ref`, from `POSTGRES_URL` or
 * `POSTGRES_URL_NON_POOLING`.
 *
 * Refuses anything but a branch-scoped connection for `ref`: the direct host
 * `db.<ref>.supabase.co`, or the shared pooler with the `postgres.<ref>` user. The server must
 * present a certificate that chains to Supabase's root, whatever `sslmode` the URL asks for;
 * `disable` is refused. The pooler gets no prepared statements, as in `src/lib/db/connection.ts`,
 * and its transaction port (6543) is moved to session mode (5432): these scripts send many queries
 * down one connection without waiting, so one database session has to answer all of them.
 *
 * @param {string} ref
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function branchConnectionOptions(ref, env = process.env) {
  const databaseUrl = env.POSTGRES_URL || env.POSTGRES_URL_NON_POOLING;
  if (!databaseUrl) {
    throw new Error(
      "Missing required environment variable: POSTGRES_URL or POSTGRES_URL_NON_POOLING",
    );
  }
  const { url, username, password, database } = parseDatabaseUrl(databaseUrl);
  const direct = url.hostname === `db.${ref}.supabase.co`;
  const pooler = url.hostname.endsWith(".pooler.supabase.com") && username === `postgres.${ref}`;
  if (
    env.SUPABASE_PREVIEW_BRANCH !== "1" ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !(direct || pooler)
  ) {
    throw new Error("Database verification is Preview-Branch-only");
  }
  if (url.searchParams.getAll("sslmode").includes("disable")) {
    throw new Error("The Preview Branch database URL may not turn TLS off");
  }

  return {
    host: url.hostname,
    port: url.port === "" || (pooler && url.port === "6543") ? 5432 : Number(url.port),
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
