import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { requiredEnv, supabaseUrl } from "@/platform/database/supabase-env";
import { AUTH_READ_DEADLINE_MS, boundedReadFetch } from "@/platform/http/bounded-reads";

function publishableKey(): string {
  return requiredEnv(["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]);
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
