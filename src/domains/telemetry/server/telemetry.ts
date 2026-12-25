import "server-only";

import { z } from "zod";

import { TELEMETRY_RATE_LIMIT, telemetryEventSchema } from "@/domains/telemetry/contract";
import { attempt } from "@/platform/database/call";
import { gatePublicRateLimit } from "@/platform/database/rate-limit";
import type { Json } from "@/platform/json";

type TelemetryStatus = 204 | 400 | 429 | 503;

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
  if (!parsed.success) return { status: 400 };

  const gated = await gatePublicRateLimit(TELEMETRY_RATE_LIMIT, headers, logOperationalFailure);
  if (!gated.ok) return { status: gated.status };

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
    gated.client,
  );
  if (!recorded.ok) {
    logOperationalFailure("analytics event record failed", {
      code: recorded.sqlstate === "" ? "invalid_result" : recorded.sqlstate,
    });
    return { status: 503 };
  }

  return { status: 204 };
}
