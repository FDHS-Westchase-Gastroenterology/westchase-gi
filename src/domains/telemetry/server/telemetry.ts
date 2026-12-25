import "server-only";

import { z } from "zod";

import { TELEMETRY_RATE_LIMIT, telemetryEventSchema } from "@/domains/telemetry/contract";
import { attempt } from "@/platform/database/call";
import { claimRateLimit, rateLimitClient } from "@/platform/database/rate-limit";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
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

  const rateAllowed = await claimRateLimit(
    TELEMETRY_RATE_LIMIT,
    rateLimitClient(headers),
    client,
    (code) => {
      logOperationalFailure("rate-limit claim failed", { code });
    },
  );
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
