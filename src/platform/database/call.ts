import "server-only";

import type { z } from "zod";

import type { Json } from "@/platform/json";

import { openDatabase } from "./client";
import type { Database } from "./client";
import type { DatabaseFunctionArgs, DatabaseFunctionName } from "./function-types";
import { rpc } from "./rpc";
import type { RpcResult } from "./rpc";
import { serviceClient } from "./service-client";
import type { ServiceClient } from "./service-client";
import { DatabaseNotConfigured, databaseSource } from "./source";
import type { DatabaseSource } from "./source";

const CALL_TIMEOUT_MS = 10_000;

/* The functions called over the direct Postgres connection. Every other one goes through the
   Supabase client. This is the only place that chooses. */
const DIRECT_FUNCTIONS: ReadonlySet<DatabaseFunctionName> = new Set(["portal_read_activity"]);

let sharedDatabase: Database | undefined;

/* `database()`'s callers answer `unavailable` without saying why, so this line is the one trace
   a deploy without a database leaves. */
function configuredSource(): DatabaseSource {
  try {
    return databaseSource();
  } catch (error) {
    if (error instanceof DatabaseNotConfigured) console.error(`[db] ${error.message}`);
    throw error;
  }
}

/**
 * The portal's direct Postgres pool: opened lazily on first use so a build without a database
 * still succeeds; without one, logs `[db] POSTGRES_URL is not set` and throws
 * `DatabaseNotConfigured`, which `attempt()` turns into `unavailable`.
 */
function database(): Database {
  if (sharedDatabase === undefined) {
    const { postgresUrl, supabaseUrl: apiUrl } = configuredSource();
    sharedDatabase = openDatabase(postgresUrl, apiUrl);
  }
  return sharedDatabase;
}

/** A connection a test or a script opened itself. */
export type CallConnection = Database | ServiceClient;

export interface Unavailable {
  readonly ok: false;
  readonly code: "unavailable";
}

/** What the database answered: a value the schema accepts, or the SQLSTATE it refused with
 * (`""` when no statement answered: no database, a timeout, a reply the schema refuses). */
export type CallAttempt<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly sqlstate: string };

function connectionFor(name: DatabaseFunctionName): CallConnection {
  return DIRECT_FUNCTIONS.has(name) ? database() : serviceClient();
}

async function send<Name extends DatabaseFunctionName>(
  connection: CallConnection,
  name: Name,
  args: DatabaseFunctionArgs[Name],
): Promise<RpcResult> {
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
  if ("transaction" in connection) return rpc(connection, name, args, signal);
  const { data, error } = await connection
    .rpc(name, args)
    .abortSignal(signal)
    .overrideTypes<Json, { merge: false }>();
  return error === null ? { data, error } : { data: null, error };
}

/**
 * Calls one `portal_*` function and keeps the SQLSTATE of a refusal, for the few callers whose
 * answer depends on it (`23505` is a duplicate). Everything else uses `call`. The database's
 * message and detail can quote row values, so neither leaves this file.
 */
export async function attempt<Name extends DatabaseFunctionName, Schema extends z.ZodType>(
  name: Name,
  args: DatabaseFunctionArgs[Name],
  schema: Schema,
  db?: CallConnection,
): Promise<CallAttempt<z.output<Schema>>> {
  try {
    const result = await send(db ?? connectionFor(name), name, args);
    if (result.error !== null) return { ok: false, sqlstate: result.error.code };
    const reply = schema.safeParse(result.data);
    return reply.success ? { ok: true, value: reply.data } : { ok: false, sqlstate: "" };
  } catch (error) {
    // Not a refusal, which arrives as `result.error`: there is no database to ask, or a bug.
    console.error("[db] call failed", {
      function: name,
      error: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, sqlstate: "" };
  }
}

/**
 * Calls one `portal_*` function and answers with its reply, or `unavailable` when the database
 * refused, did not answer within 10 seconds, or replied with something `schema` does not accept.
 * `db` is for tests and scripts; the app leaves it out and this file picks the connection.
 */
export async function call<Name extends DatabaseFunctionName, Schema extends z.ZodType>(
  name: Name,
  args: DatabaseFunctionArgs[Name],
  schema: Schema,
  db?: CallConnection,
): Promise<z.output<Schema> | Unavailable> {
  const reply = await attempt(name, args, schema, db);
  return reply.ok ? reply.value : { ok: false, code: "unavailable" };
}
