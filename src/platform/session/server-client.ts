import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

import { requiredEnv, supabaseUrl } from "@/platform/database/supabase-env";
import { AUTH_READ_DEADLINE_MS, boundedAuthFetch } from "@/platform/http/bounded-reads";

interface PendingCookie {
  readonly name: string;
  readonly value: string;
  readonly options: CookieOptions;
}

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
    global: { fetch: boundedAuthFetch(AUTH_READ_DEADLINE_MS) },
  });
}

/**
 * Like `serverClient()`, but buffers cookie writes until the caller confirms Auth answered.
 * Prevents an outage refresh failure (408/429/5xx) from wiping staff cookies in Route Handlers
 * and Server Actions.
 */
export async function bufferedServerClient() {
  const cookieStore = await cookies();
  const jar = new Map(cookieStore.getAll().map(({ name, value }) => [name, value]));
  const pending: PendingCookie[] = [];
  const latestWrites = new Map<string, PendingCookie>();

  const client = createServerClient(supabaseUrl(), publishableKey(), {
    cookies: {
      getAll() {
        return [...jar.entries()].map(([name, value]) => ({ name, value }));
      },
      setAll(cookiesToSet) {
        for (const cookie of cookiesToSet) {
          if (cookie.value === "" || cookie.options.maxAge === 0) {
            jar.delete(cookie.name);
          } else {
            jar.set(cookie.name, cookie.value);
          }
          pending.push(cookie);
          latestWrites.set(cookie.name, cookie);
        }
      },
    },
    global: { fetch: boundedAuthFetch(AUTH_READ_DEADLINE_MS) },
  });

  function commitCookies(includeDeletions = true): void {
    const hasSessionWrite = [...latestWrites.values()].some(
      (cookie) => cookie.value !== "" && cookie.options.maxAge !== 0,
    );
    if (!includeDeletions && !hasSessionWrite) return;
    try {
      for (const { name, value, options } of pending) {
        cookieStore.set(name, value, options);
      }
    } catch {
      // Server Components cannot write cookies. The portal proxy owns refresh-cookie writes.
    }
  }

  return { client, commitCookies };
}
