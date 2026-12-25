import "server-only";

import { openDatabase } from "./client";
import type { Database } from "./client";
import { DatabaseNotConfigured, databaseSource } from "./source";
import type { DatabaseSource } from "./source";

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
 * The portal's database: a direct Postgres connection to the same Supabase database the
 * service client reaches through PostgREST, from `databaseSource()`. One pool per server
 * instance, opened on first use, so a build without a database still succeeds; without one,
 * this logs `[db] POSTGRES_URL is not set` and throws `DatabaseNotConfigured`, which each caller
 * turns into its `unavailable` outcome.
 */
export function database(): Database {
  if (sharedDatabase === undefined) {
    const { postgresUrl, supabaseUrl: apiUrl } = configuredSource();
    sharedDatabase = openDatabase(postgresUrl, apiUrl);
  }
  return sharedDatabase;
}
