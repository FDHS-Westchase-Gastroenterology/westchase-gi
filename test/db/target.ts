import { parsePostgresUrl, supabaseProjectRef } from "@/platform/database/connection";

import { assertSafeE2ETarget } from "../../scripts/target-guard";

const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/u;

/**
 * The database `npm run test:db` may read: a loopback cluster, or the allowlisted Preview Branch
 * that `scripts/target-guard.ts` accepts. Anything else throws while the suite loads, before a
 * connection opens. A missing `POSTGRES_URL` throws too, so the suite can never pass by skipping.
 */
export function databaseTarget(env: Readonly<Record<string, string | undefined>>) {
  const postgresUrl = env.POSTGRES_URL?.trim() ?? "";
  if (postgresUrl === "") {
    throw new Error("npm run test:db needs POSTGRES_URL: a local cluster or the Preview Branch");
  }
  const connection = parsePostgresUrl(postgresUrl);
  if (LOOPBACK.test(new URL(postgresUrl).hostname)) return { postgresUrl, loopback: true };

  assertSafeE2ETarget(env);
  const allowed = env.PLAYWRIGHT_ALLOWED_SUPABASE_PROJECT_REF?.trim();
  if (supabaseProjectRef(connection) !== allowed) {
    throw new Error("POSTGRES_URL does not name the allowlisted Preview Branch");
  }
  return { postgresUrl, loopback: false };
}
