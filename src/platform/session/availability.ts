import type { CookieOptions } from "@supabase/ssr";
import { isAuthApiError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import type { AuthError } from "@supabase/supabase-js";

export interface BufferedCookie {
  readonly name: string;
  readonly value: string;
  readonly options: CookieOptions;
}

/**
 * Buffers Supabase SSR cookie writes until Auth answers: rotated refresh cookies survive a
 * later outage, while pure session deletions are withheld so an outage never signs staff out.
 */
export function createCookieBuffer(initial: readonly Readonly<{ name: string; value: string }>[]) {
  const jar = new Map(initial.map(({ name, value }) => [name, value]));
  const pending: BufferedCookie[] = [];
  const latestWrites = new Map<string, BufferedCookie>();
  const pendingHeaders: Record<string, string> = {};

  return {
    cookies: {
      getAll() {
        return [...jar.entries()].map(([name, value]) => ({ name, value }));
      },
      setAll(cookiesToSet: readonly BufferedCookie[], headers?: Readonly<Record<string, string>>) {
        for (const cookie of cookiesToSet) {
          if (cookie.value === "" || cookie.options.maxAge === 0) jar.delete(cookie.name);
          else jar.set(cookie.name, cookie.value);
          pending.push(cookie);
          latestWrites.set(cookie.name, cookie);
        }
        if (headers !== undefined) Object.assign(pendingHeaders, headers);
      },
    },
    pending,
    pendingHeaders,
    hasSessionWrite(): boolean {
      return [...latestWrites.values()].some(
        (cookie) => cookie.value !== "" && cookie.options.maxAge !== 0,
      );
    },
  };
}

/** Survives to the browser, where Next.js replaces a server error's message. */
export const PORTAL_UNAVAILABLE_DIGEST = "PORTAL_UNAVAILABLE";

/**
 * Auth or the database gave no answer, so nobody knows who is asking. Not a refusal and never a
 * grant: whoever catches it shows no portal data and runs nothing. It carries no cause, because
 * Next.js logs it and a provider's message can name an account.
 */
export class PortalUnavailableError extends Error {
  readonly digest = PORTAL_UNAVAILABLE_DIGEST;

  constructor() {
    super("Portal access could not be checked");
    this.name = "PortalUnavailableError";
  }
}

/** For a form that answers an outage itself: no session when access could not be checked. */
export function nullWhenUnavailable(error: Error): null {
  if (error instanceof PortalUnavailableError) return null;
  throw error;
}

/** Whether Auth failed to answer, as opposed to answering that there is no valid session. */
export function authGaveNoAnswer(error: AuthError | null): boolean {
  if (error === null) return false;
  if (isAuthApiError(error)) {
    return error.status === 408 || error.status === 429 || error.status >= 500;
  }
  return isAuthRetryableFetchError(error) || error.name === "AuthUnknownError";
}
