import "server-only";

import { createClient } from "@supabase/supabase-js";

import { boundedReadFetch, PAGE_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";

import { requiredEnv, supabaseUrl } from "./supabase-env";

/**
 * Temporary compatibility bridge: both hosted projects rejected the configured
 * opaque secret for Auth Admin while the legacy service-role JWT succeeded.
 * Keep this single selector until provider canaries prove opaque-key parity.
 */
export function serviceRoleKey(): string {
  return requiredEnv(["SUPABASE_SERVICE_ROLE_KEY"]);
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

/**
 * Privileged client that keeps postgrest-js's longer retry schedule (1, 2, 4 s) without layering
 * `boundedReadFetch`'s inner retry on top. Pass an explicit `.abortSignal(...)` on reads.
 */
export function retryingServiceClient() {
  return createClient(supabaseUrl(), serviceRoleKey(), {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    db: { retry: true },
  });
}
