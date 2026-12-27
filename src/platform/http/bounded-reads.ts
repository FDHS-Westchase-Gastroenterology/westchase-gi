/* How long a call to the private Medplum server may take, and how often it is tried. The SDK sets
   no deadline and would repeat a failed call itself, writes included; every client is therefore
   built with one of these two and no retries of its own. */

/** The reads that decide who is asking: the session's membership, role and factor. */
export const AUTH_READ_DEADLINE_MS = 4000;
/** Page data. */
export const PAGE_READ_DEADLINE_MS = 10_000;
/** One attempt to commit. A write cut short here has an unknown outcome. */
export const WRITE_DEADLINE_MS = 10_000;

const RETRY_WAIT_MS = 150;
/** The service, or the load balancer in front of it, is unavailable. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);

/** Ends early on an abort; the caller then rejects with the signal's own reason. */
async function pause(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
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
): AbortSignal {
  const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : null);
  const deadline = AbortSignal.timeout(deadlineMs);
  return callerSignal === null ? deadline : AbortSignal.any([callerSignal, deadline]);
}

/**
 * Whether a request only reads. A FHIR search is sent as a POST so that a name or a phone number
 * never enters a URL, and it changes nothing. Any other POST is a write.
 */
export function isReadRequest(input: string | URL | Request, init?: RequestInit): boolean {
  const method = requestMethod(input, init);
  if (method === "GET" || method === "HEAD") return true;
  if (method !== "POST") return false;
  try {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    return /\/fhir\/R4\/[A-Z][A-Za-z]+\/_search$/u.test(pathname);
  } catch {
    return false;
  }
}

/**
 * `fetch` for a client that reads. A read is tried once more after 150 ms when it gets no answer
 * or finds the service unavailable, and both tries share one deadline. A write is sent once: one
 * that timed out has an unknown outcome, so only the command protocol may send it again.
 */
export function boundedFetch(
  readDeadlineMs: number,
  { writeDeadlineMs = WRITE_DEADLINE_MS, send = fetch }: BoundedFetchOptions = {},
): typeof fetch {
  return async (input, init) => {
    if (!isReadRequest(input, init)) {
      return send(input, { ...init, signal: combinedSignal(input, init, writeDeadlineMs) });
    }

    const signal = combinedSignal(input, init, readDeadlineMs);
    try {
      const response = await send(input, { ...init, signal });
      if (!RETRYABLE_STATUSES.has(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (signal.aborted) throw error;
    }
    await pause(signal);
    signal.throwIfAborted();
    return send(input, { ...init, signal });
  };
}

interface BoundedFetchOptions {
  readonly writeDeadlineMs?: number;
  /** What sends the request; the platform's `fetch` outside tests. */
  readonly send?: typeof fetch;
}
