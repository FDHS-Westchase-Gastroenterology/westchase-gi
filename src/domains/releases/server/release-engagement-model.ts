import "server-only";

import { z } from "zod";

import { fromRow } from "@/platform/database/from-row";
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

function viewsAreInOrder({ firstOpenedAt, lastViewedAt }: Engagement): boolean {
  return Date.parse(lastViewedAt) >= Date.parse(firstOpenedAt);
}

function guideIsConsistent({ guideOpenCount, guideOpenedAt, lastGuideOpenedAt }: Engagement) {
  if (guideOpenCount === 0) return guideOpenedAt === null && lastGuideOpenedAt === null;
  return (
    guideOpenedAt !== null &&
    lastGuideOpenedAt !== null &&
    Date.parse(lastGuideOpenedAt) >= Date.parse(guideOpenedAt)
  );
}

function dismissIsConsistent({ dismissCount, lastDismissedAt }: Engagement): boolean {
  return dismissCount === 0 ? lastDismissedAt === null : lastDismissedAt !== null;
}

const engagementRow = fromRow(
  engagementSchema
    .refine(viewsAreInOrder)
    .refine(guideIsConsistent)
    .refine(dismissIsConsistent)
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
