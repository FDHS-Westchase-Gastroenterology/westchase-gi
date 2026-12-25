import "server-only";

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { REQUEST_TIMES } from "@/domains/requests/contract/intake";
import { ATTENTION_BUCKETS } from "@/domains/requests/contract/queue-attention-contracts";
import { REQUEST_STATUSES } from "@/domains/requests/contract/workflow";
import type { RequestStatus } from "@/domains/requests/contract/workflow";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import type { Actor } from "@/platform/session/auth";

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({ offset: true });

const worklistRowSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    phone: z.string(),
    location: z.enum(REQUEST_LOCATIONS),
    preferred_time: z.enum(REQUEST_TIMES),
    locale: z.string(),
    status: z.enum(REQUEST_STATUSES),
    created_at: timestamp,
    follow_up_at: timestamp.nullable(),
    legacy_review_required: z.boolean(),
    version: count.positive(),
    bucket: z.enum(ATTENTION_BUCKETS),
    last_activity_at: timestamp.nullable(),
    last_activity_by: z.string().nullable(),
    // Absent until the linked-patient migration lands; the card then keeps the handoff path.
    patient_id: z.uuid().nullable().default(null),
  })
  .transform(({ last_activity_at, last_activity_by, patient_id, ...row }) => ({
    ...row,
    lastActivityAt: last_activity_at,
    lastActivityBy: last_activity_by,
    patientId: patient_id,
  }));

const worklistPageSchema = z.union([
  z.object({
    ok: z.literal(true),
    total: count,
    counts: z.object({ new: count, contacted: count, scheduled: count, closed: count }),
    items: z.array(worklistRowSchema),
    nextOffset: count.nullable(),
  }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["invalid_query", "unauthorized", "forbidden", "unavailable"]),
  }),
]);

/** One page of the worklist in attention order, over every status unless some are named. */
export async function readRequestWorklist(
  actor: Pick<Actor, "id">,
  page: Readonly<{ statuses?: readonly RequestStatus[]; offset: number; limit: number }>,
  now: Date,
  db?: CallConnection,
): Promise<z.output<typeof worklistPageSchema>> {
  return call(
    "portal_read_request_worklist",
    { p_actor_id: actor.id, p_filter: { ...page, now: now.toISOString() } },
    worklistPageSchema,
    db,
  );
}
