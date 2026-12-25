import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { openDatabase } from "@/lib/db/client";
import type { Database } from "@/lib/db/client";
import { DatabaseNotConfigured, databaseSource } from "@/lib/db/source";
import type { DatabaseSource } from "@/lib/db/source";

import { AUTH_READ_DEADLINE_MS, boundedReadFetch, PAGE_READ_DEADLINE_MS } from "./bounded-reads";

function requiredEnv(names: readonly string[]): string {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value !== undefined && value !== "") return value;
  }

  throw new Error(`Missing required server environment: ${names.join(" or ")}`);
}

function supabaseUrl(): string {
  return requiredEnv(["NEXT_PUBLIC_SUPABASE_URL"]);
}

function publishableKey(): string {
  return requiredEnv(["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
}

/**
 * Temporary compatibility bridge: both hosted projects rejected the configured
 * opaque secret for Auth Admin while the legacy service-role JWT succeeded.
 * Keep this single selector until provider canaries prove opaque-key parity.
 */
export function serviceRoleKey(): string {
  return requiredEnv(["SUPABASE_SERVICE_ROLE_KEY"]);
}

/** Build an application-owned URL without accepting an absolute/open-redirect
 * target. HTTP remains valid for local Playwright; production supplies HTTPS. */
export function portalUrl(path: string): string | null {
  const base = process.env.PORTAL_BASE_URL?.trim();
  if (base === undefined || base === "" || !path.startsWith("/") || path.startsWith("//")) {
    return null;
  }

  try {
    const baseUrl = new URL(base);
    if (
      (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") ||
      baseUrl.username ||
      baseUrl.password
    ) {
      return null;
    }

    const target = new URL(path, baseUrl);
    return target.origin === baseUrl.origin ? target.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Request-scoped, cookie-bound client for later portal auth work.
 * Authorization callers must verify identity with getClaims()/getUser(), never
 * trust getSession() or user-editable metadata.
 */
export async function serverClient() {
  const cookieStore = await cookies();

  return createServerClient(supabaseUrl(), publishableKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot write cookies. The portal proxy added by
          // The auth packet owns refresh-cookie writes for those requests.
        }
      },
    },
    global: { fetch: boundedReadFetch(AUTH_READ_DEADLINE_MS) },
  });
}

/**
 * Server-only privileged client. A fresh instance avoids sharing request/auth
 * state and the service key is never exposed through a NEXT_PUBLIC variable.
 * `boundedReadFetch` owns the read deadline and the one retry. `db.timeout` stays
 * unset because it would also cut writes short.
 */
export function serviceClient() {
  return createClient(supabaseUrl(), serviceRoleKey(), {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    db: { retry: false },
    global: { fetch: boundedReadFetch(PAGE_READ_DEADLINE_MS) },
  });
}

export type ServiceClient = ReturnType<typeof serviceClient>;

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
