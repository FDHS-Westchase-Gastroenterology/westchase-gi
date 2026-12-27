import "server-only";

import { createHmac } from "node:crypto";

import { requiredSetting } from "@/platform/medplum/settings";

import { table } from "./stores";
import { secondsAt, StoreUnavailable } from "./table";
import type { ItemTable } from "./table";

export interface RateLimit {
  /** The HMAC domain. Every limit has its own, because all of them count in one table. */
  readonly domain: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

type LogFailure = (
  event: string,
  context?: Readonly<Record<string, number | string | null>>,
) => void;

function nonEmpty(entry: string | undefined): string | null {
  const trimmed = entry?.trim();
  return trimmed === undefined || trimmed === "" ? null : trimmed;
}

/**
 * TRUSTED_PROXY_HOPS, unset or empty meaning 1. Any other value that is not a positive integer
 * throws: a mistyped count would otherwise put every client in the wrong bucket silently.
 */
function trustedProxyHops(): number {
  const configured = process.env.TRUSTED_PROXY_HOPS;
  if (configured === undefined || configured === "") return 1;
  if (!/^[1-9]\d*$/.test(configured)) {
    throw new Error(`TRUSTED_PROXY_HOPS must be a positive integer; got "${configured}"`);
  }
  return Number(configured);
}

/**
 * The client's address as our outermost proxy saw it, or null when no proxy reported one:
 * TRUSTED_PROXY_HOPS counts from the right of X-Forwarded-For, past what a client could write.
 */
export function clientAddress(headers: Headers): string | null {
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor === null) return null;
  const entries = forwardedFor.split(",");
  return nonEmpty(entries[Math.max(entries.length - trustedProxyHops(), 0)]);
}

/**
 * Who a public endpoint counts: the address our own proxy added, not one the client sent.
 * Callers without an address share the "missing" bucket.
 */
export const rateLimitClient = (headers: Headers): string =>
  (clientAddress(headers) ?? "missing").toLowerCase();

/** One caller in one window. Only an HMAC is stored, so an address can't be guessed offline. */
function bucketKey(limit: RateLimit, subject: string, window: number): string {
  const digest = createHmac("sha256", requiredSetting("RATE_LIMIT_HMAC_KEY"))
    .update(limit.domain)
    .update(subject)
    .digest("hex");
  return `${digest}:${limit.windowSeconds}:${window}`;
}

/**
 * Counts one use against a limit: whether it is allowed, or null when that can't be checked. The
 * window's bucket is counted in one atomic step, so concurrent callers never share a turn.
 */
export async function claimRateLimit(
  limit: RateLimit,
  subject: string,
  { buckets, now = Date.now() }: { readonly buckets?: ItemTable; readonly now?: number } = {},
): Promise<boolean | null> {
  const window = Math.floor(now / 1000 / limit.windowSeconds);
  try {
    const count = await (buckets ?? table("rateLimits")).add(
      { bucketKey: bucketKey(limit, subject, window) },
      1,
      { expiresAt: secondsAt(now) + 2 * limit.windowSeconds },
    );
    return count <= limit.limit;
  } catch (error) {
    if (error instanceof StoreUnavailable) return null;
    throw error;
  }
}

/** Claims one use of a public endpoint for the caller, logging only codes. */
export async function gatePublicRateLimit(
  limit: RateLimit,
  headers: Headers,
  logFailure: LogFailure,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly status: 429 | 503 }> {
  let allowed: boolean | null;
  try {
    allowed = await claimRateLimit(limit, rateLimitClient(headers));
  } catch {
    allowed = null;
  }
  if (allowed === null) {
    logFailure("rate-limit claim failed", { code: "store_unavailable" });
    return { ok: false, status: 503 };
  }
  return allowed ? { ok: true } : { ok: false, status: 429 };
}
