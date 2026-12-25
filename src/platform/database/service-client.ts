import "server-only";

import { createClient } from "@supabase/supabase-js";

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
 */
export function serviceClient() {
  return createClient(supabaseUrl(), serviceRoleKey(), {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

export type ServiceClient = ReturnType<typeof serviceClient>;
