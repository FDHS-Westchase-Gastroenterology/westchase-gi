import "server-only";

import { TELEMETRY_RATE_LIMIT, telemetryEventSchema } from "@/domains/telemetry/contract";
import type { Json } from "@/platform/json";
import { gatePublicRateLimit } from "@/platform/store/rate-limits";
import { countEvent } from "@/platform/store/telemetry";
import { practiceDate } from "@/platform/time/week-calendar";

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

  try {
    await countEvent(parsed.data, practiceDate(new Date()));
  } catch {
    logOperationalFailure("analytics event record failed", { code: "store_unavailable" });
    return { status: 503 };
  }

  return { status: 204 };
}
