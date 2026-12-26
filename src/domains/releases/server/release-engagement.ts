import "server-only";

import { z } from "zod";

import { fromRow } from "@/platform/database/from-row";
import { serviceClient } from "@/platform/database/service-client";
import { jsonTimestampSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

/* Narrower than `z.uuid()`, which also accepts the nil and max UUIDs. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const filledText = z.string().trim().min(1);
const count = z.number().int().min(0).max(2147483647);

const profileRow = fromRow(
  z.object({ displayName: filledText, email: filledText, active: z.boolean() }),
);

const engagementSchema = z.object({
  staffUserId: z.string().regex(UUID_PATTERN),
  profile: profileRow,
  firstOpenedAt: jsonTimestampSchema,
  lastViewedAt: jsonTimestampSchema,
  viewCount: count.min(1),
  acknowledgedAt: jsonTimestampSchema.nullable(),
  hiddenAt: jsonTimestampSchema.nullable(),
  guideOpenedAt: jsonTimestampSchema.nullable(),
  lastGuideOpenedAt: jsonTimestampSchema.nullable(),
  guideOpenCount: count,
  lastDismissedAt: jsonTimestampSchema.nullable(),
  dismissCount: count,
});
type Engagement = Readonly<z.output<typeof engagementSchema>>;

const isConsistentPair = (n: number, first: string | null, last: string | null) =>
  n === 0
    ? first === null && last === null
    : first !== null && last !== null && Date.parse(last) >= Date.parse(first);

const engagementRow = fromRow(
  engagementSchema
    .refine((e: Engagement) => Date.parse(e.lastViewedAt) >= Date.parse(e.firstOpenedAt))
    .refine((e: Engagement) =>
      isConsistentPair(e.guideOpenCount, e.guideOpenedAt, e.lastGuideOpenedAt),
    )
    .refine((e: Engagement) =>
      e.dismissCount === 0 ? e.lastDismissedAt === null : e.lastDismissedAt !== null,
    )
    .transform(({ staffUserId, profile, ...rest }) => ({ staffUserId, ...profile, ...rest })),
);
export type PortalReleaseEngagementRow = Readonly<z.output<typeof engagementRow>>;

export type PortalReleaseEngagementResult =
  | { status: "available"; rows: PortalReleaseEngagementRow[] }
  | { status: "unavailable" };

/** Every row, or `unavailable` when one of them is not a row the database should hold. */
export function parsePortalReleaseEngagementRows(value: Json): PortalReleaseEngagementResult {
  const rows = z.array(engagementRow).safeParse(value);
  return rows.success ? { status: "available", rows: rows.data } : { status: "unavailable" };
}

export async function getPortalReleaseEngagement(
  releaseId: string,
): Promise<PortalReleaseEngagementResult> {
  try {
    const result = await serviceClient()
      .from("portal_release_states")
      .select(
        `
          staff_user_id,
          first_opened_at,
          last_viewed_at,
          view_count,
          acknowledged_at,
          hidden_at,
          guide_opened_at,
          last_guide_opened_at,
          guide_open_count,
          last_dismissed_at,
          dismiss_count,
          profile:staff_profiles!portal_release_states_staff_user_id_fkey (
            display_name,
            email,
            active
          )
        `,
      )
      .eq("release_id", releaseId)
      .order("first_opened_at", { ascending: false })
      .order("staff_user_id", { ascending: true });

    if (result.error !== null) return { status: "unavailable" };
    return parsePortalReleaseEngagementRows(result.data);
  } catch {
    return { status: "unavailable" };
  }
}
