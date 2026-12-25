import "server-only";

import { requestWorklistInputSchema } from "@/domains/requests/contract/worklist";
import type {
  RequestWorklistInput,
  RequestWorklistOutcome,
} from "@/domains/requests/contract/worklist";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import type { Actor } from "@/platform/session/auth";

import { requestWorklistDatabaseSchema } from "./worklist-rows";

export async function readRequestWorklist(
  actor: Actor,
  input: Readonly<RequestWorklistInput>,
  now = new Date(),
  db?: CallConnection,
): Promise<RequestWorklistOutcome> {
  const parsed = requestWorklistInputSchema.safeParse(input);
  if (!parsed.success || !Number.isFinite(now.getTime()))
    return { ok: false, code: "invalid_query" };
  const operation = parsed.data;
  const filter = {
    query: operation.query,
    statuses: operation.statuses,
    buckets: operation.buckets,
    location: operation.location,
    receivedFrom: operation.receivedFrom,
    receivedTo: operation.receivedTo,
    ...(operation.action === "page"
      ? { offset: operation.offset, limit: operation.limit }
      : { neighborId: operation.requestId }),
  };
  return call(
    "portal_read_request_worklist",
    { p_actor_id: actor.id, p_filter: { ...filter, now: now.toISOString() } },
    requestWorklistDatabaseSchema,
    db,
  );
}
