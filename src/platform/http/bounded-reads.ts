/* How long a Supabase read may take, and how often it is tried. The libraries set no deadline, and
   postgrest-js retries a failed read after 1, 2 and 4 s; a page would hold staff for all of it. */

/** The two reads that decide who is asking: the Auth user (or signing keys) and the staff profile. */
export const AUTH_READ_DEADLINE_MS = 4000;
/** Page data, the same limit the RPC calls set for themselves. */
export const PAGE_READ_DEADLINE_MS = 10_000;

const RETRY_WAIT_MS = 150;
/** The statuses postgrest-js retries: the service, or Cloudflare in front of it, is unavailable. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([503, 520]);

/** Ends early on an abort; the fetch that follows then rejects with the signal's own reason. */
async function pause(signal: AbortSignal): Promise<void> {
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

/**
 * `fetch` for a Supabase client. A GET or HEAD is tried once more after 150 ms when it gets no
 * answer or 503, and both tries share one deadline. Any other method goes to `fetch` untouched:
 * a write that timed out has an unknown outcome, so it is never cut short or repeated here.
 */
export function boundedReadFetch(deadlineMs: number): typeof fetch {
  return async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method !== "GET" && method !== "HEAD") return fetch(input, init);

    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : null);
    const deadline = AbortSignal.timeout(deadlineMs);
    const signal = callerSignal === null ? deadline : AbortSignal.any([callerSignal, deadline]);

    try {
      const response = await fetch(input, { ...init, signal });
      if (!RETRYABLE_STATUSES.has(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (signal.aborted) throw error;
    }
    await pause(signal);
    return fetch(input, { ...init, signal });
  };
}
