import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { clientAddress } from "@/platform/http/client-address";

import { attempt } from "./call";
import { serviceClient, serviceRoleKey } from "./service-client";
import type { ServiceClient } from "./service-client";

interface RateLimit {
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

/** Opens the service client and claims one public endpoint rate-limit slot, logging only codes. */
export async function gatePublicRateLimit(
  limit: RateLimit,
  headers: Headers,
  logFailure: (event: string, context?: Readonly<Record<string, number | string | null>>) => void,
): Promise<
  | { readonly ok: true; readonly client: ServiceClient }
  | { readonly ok: false; readonly status: 429 | 503 }
> {
  let client: ServiceClient;
  try {
    client = serviceClient();
  } catch {
    logFailure("service client unavailable");
    return { ok: false, status: 503 };
  }
  const allowed = await claimRateLimit(limit, rateLimitClient(headers), client, (code) => {
    logFailure("rate-limit claim failed", { code });
  });
  if (allowed === null) return { ok: false, status: 503 };
  return allowed ? { ok: true, client } : { ok: false, status: 429 };
}
