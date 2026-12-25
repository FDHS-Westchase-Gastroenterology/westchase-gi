import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { clientAddress } from "@/platform/http/client-address";

import { attempt } from "./call";
import { serviceRoleKey } from "./service-client";
import type { ServiceClient } from "./service-client";

export interface RateLimit {
  /** The HMAC domain. Every limit has its own, because all of them count in one table. */
  readonly domain: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

/**
 * Who a public endpoint counts: the address our own proxy added (see `clientAddress`), not one
 * the client sent. Callers without an address share the "missing" bucket.
 */
export function rateLimitClient(headers: Headers): string {
  return (clientAddress(headers) ?? "missing").toLowerCase();
}

/**
 * Counts one use against a limit: whether it is allowed, or null when that can't be checked,
 * which `onFailure` hears as a stable code. The subject is stored only as an HMAC, so an address
 * can't be guessed offline.
 */
export async function claimRateLimit(
  { domain, limit, windowSeconds }: RateLimit,
  subject: string,
  db: ServiceClient,
  onFailure?: (code: string) => void,
): Promise<boolean | null> {
  const claim = await attempt(
    "portal_check_intake_rate_limit",
    {
      p_client_hash: createHmac("sha256", serviceRoleKey())
        .update(domain)
        .update(subject)
        .digest("hex"),
      p_limit: limit,
      p_window_seconds: windowSeconds,
    },
    z.boolean(),
    db,
  );
  if (claim.ok) return claim.value;
  onFailure?.(claim.sqlstate === "" ? "invalid_result" : claim.sqlstate);
  return null;
}
