import { z } from "zod";

import { jsonTimestampSchema } from "@/platform/json";

export const PORTAL_RELEASE_WINDOW_MS = 48 * 60 * 60 * 1000;

export type PortalReleaseState =
  | { status: "unseen" }
  | {
      status: "available";
      firstOpenedAt: string;
      acknowledgedAt: string | null;
    }
  | { status: "hidden" }
  | { status: "expired" }
  | { status: "unavailable" };

export const portalReleaseStateRowSchema = z.object({
  first_opened_at: jsonTimestampSchema,
  acknowledged_at: jsonTimestampSchema.nullable(),
  hidden_at: jsonTimestampSchema.nullable(),
});

export function derivePortalReleaseState(
  row: Readonly<z.output<typeof portalReleaseStateRowSchema>> | null,
): PortalReleaseState {
  if (row === null) return { status: "unseen" };
  if (row.hidden_at !== null) return { status: "hidden" };
  if (Date.parse(row.first_opened_at) + PORTAL_RELEASE_WINDOW_MS <= Date.now()) {
    return { status: "expired" };
  }
  return {
    status: "available",
    firstOpenedAt: row.first_opened_at,
    acknowledgedAt: row.acknowledged_at,
  };
}
