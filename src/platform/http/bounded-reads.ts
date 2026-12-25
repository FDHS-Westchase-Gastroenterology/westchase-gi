/* How long a Supabase read may take, and how often it is tried. The libraries set no deadline, and
   postgrest-js retries a failed read after 1, 2 and 4 s; a page would hold staff for all of it. */

/** The two reads that decide who is asking: the Auth user (or signing keys) and the staff profile. */
export const AUTH_READ_DEADLINE_MS = 4000;
/** Page data, the same limit the RPC calls set for themselves. */
export const PAGE_READ_DEADLINE_MS = 10_000;

const RETRY_WAIT_MS = 150;
/** The statuses postgrest-js retries: the service, or Cloudflare in front of it, is unavailable. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([503, 520]);

/** Ends early on an abort; the caller then rejects with the signal's own reason. */
function pause(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, RETRY_WAIT_MS);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function requestMethod(input: string | URL | Request, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
}

function combinedSignal(
  input: string | URL | Request,
  init: RequestInit | undefined,
  deadlineMs: number,
): { readonly callerSignal: AbortSignal | null; readonly signal: AbortSignal } {
  const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : null);
  const deadline = AbortSignal.timeout(deadlineMs);
  return {
    callerSignal,
    signal: callerSignal === null ? deadline : AbortSignal.any([callerSignal, deadline]),
  };
}

function isRefreshTokenRequest(input: string | URL | Request, method: string): boolean {
  if (method !== "POST") return false;
  try {
    const url = new URL(input instanceof Request ? input.url : input);
    return (
      url.pathname.endsWith("/auth/v1/token") &&
      url.searchParams.get("grant_type") === "refresh_token"
    );
  } catch {
    return false;
  }
}

/**
 * `fetch` for a Supabase client. A GET or HEAD is tried once more after 150 ms when it gets no
 * answer or 503, and both tries share one deadline. Any other method goes to `fetch` untouched:
 * a write that timed out has an unknown outcome, so it is never cut short or repeated here.
 */
export function boundedReadFetch(deadlineMs: number): typeof fetch {
  return async (input, init) => {
    const method = requestMethod(input, init);
    if (method !== "GET" && method !== "HEAD") return fetch(input, init);

    const { signal } = combinedSignal(input, init, deadlineMs);

    try {
      const response = await fetch(input, { ...init, signal });
      if (!RETRYABLE_STATUSES.has(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (signal.aborted) throw error;
    }
    await pause(signal);
    signal.throwIfAborted();
    return fetch(input, { ...init, signal });
  };
}

/**
 * `fetch` for a Supabase Auth client. GET/HEAD reads use `boundedReadFetch`. Refresh-token POSTs
 * share the same deadline and fail fast as 408 on 5xx, network drops, or timeout so auth-js exits
 * its 30 s retry loop without re-sending a rotating refresh token. Callers must discard session
 * cookie deletions whenever `authGaveNoAnswer` is true. Other writes pass through untouched.
 */
export function boundedAuthFetch(deadlineMs: number): typeof fetch {
  const read = boundedReadFetch(deadlineMs);
  return async (input, init) => {
    const method = requestMethod(input, init);
    if (!isRefreshTokenRequest(input, method)) return read(input, init);

    const { callerSignal, signal } = combinedSignal(input, init, deadlineMs);

    try {
      const response = await fetch(input, { ...init, signal });
      if (response.status >= 500) {
        await response.body?.cancel();
        return Response.json({ message: "Unavailable" }, { status: 408 });
      }
      return response;
    } catch (error) {
      if (callerSignal?.aborted === true) throw error;
      return Response.json({ message: "Unavailable" }, { status: 408 });
    }
  };
}
