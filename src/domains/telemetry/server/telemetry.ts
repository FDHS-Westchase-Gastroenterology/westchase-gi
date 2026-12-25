import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import {
  TELEMETRY_CLIENT_HASH_DOMAIN,
  TELEMETRY_RATE_LIMIT,
  telemetryEventSchema,
} from "@/domains/telemetry/contract";
import { attempt } from "@/platform/database/call";
import { serviceClient, serviceRoleKey } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { clientAddress } from "@/platform/http/client-address";
import type { Json } from "@/platform/json";

export type TelemetryStatus = 204 | 400 | 429 | 503;

function logOperationalFailure(
  event: string,
  context: Readonly<Record<string, number | string | null>> = {},
) {
  // Never pass telemetry payloads here: IDs, counts, status codes, and
  // Stable codes only — mirror intake logOperationalFailure discipline.
  console.error(`[telemetry] ${event}`, context);
}

function clientHash(headers: Headers): string {
  const address = clientAddress(headers) ?? "missing";

  // Counts are directional, not forensic. The address is the entry our own
  // Proxy added (see clientAddress), not one the client sent; callers
  // Without an address share the "missing" bucket. HMAC prevents offline
  // Address guessing. Distinct domain from Intake so throttle buckets never
  // Mix.
  return createHmac("sha256", serviceRoleKey())
    .update(TELEMETRY_CLIENT_HASH_DOMAIN)
    .update(address.toLowerCase())
    .digest("hex");
}

async function rateLimitAllows(client: ServiceClient, headers: Headers): Promise<boolean | null> {
  const claim = await attempt(
    "portal_check_intake_rate_limit",
    {
      p_client_hash: clientHash(headers),
      p_limit: TELEMETRY_RATE_LIMIT.limit,
      p_window_seconds: TELEMETRY_RATE_LIMIT.windowSeconds,
    },
    z.boolean(),
    client,
  );
  if (!claim.ok) {
    logOperationalFailure("rate-limit claim failed", {
      code: claim.sqlstate === "" ? "invalid_result" : claim.sqlstate,
    });
    return null;
  }

  return claim.value;
}

export async function processTelemetry(
  rawInput: Json | null,
  headers: Headers,
): Promise<{ status: TelemetryStatus }> {
  const parsed = telemetryEventSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { status: 400 };
  }

  let client: ServiceClient;
  try {
    client = serviceClient();
  } catch {
    logOperationalFailure("service client unavailable");
    return { status: 503 };
  }

  const rateAllowed = await rateLimitAllows(client, headers);
  if (rateAllowed === null) {
    return { status: 503 };
  }
  if (!rateAllowed) {
    return { status: 429 };
  }

  const input = parsed.data;
  const recorded = await attempt(
    "portal_record_analytics_event",
    {
      p_event: input.event,
      p_route_template: input.routeTemplate,
      p_locale: input.locale,
      p_device_class: input.deviceClass,
    },
    z.literal(true),
    client,
  );
  if (!recorded.ok) {
    logOperationalFailure("analytics event record failed", {
      code: recorded.sqlstate === "" ? "invalid_result" : recorded.sqlstate,
    });
    return { status: 503 };
  }

  return { status: 204 };
}
