import "server-only";

import {
  ACTIVITY_PAGE_SIZE,
  activityCursorSchema,
  activityFiltersSchema,
  activityPageSchema,
} from "@/domains/activity/contract/activity-contracts";
import type {
  ActivityCursor,
  ActivityFilters,
  ActivityPage,
} from "@/domains/activity/contract/activity-contracts";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import type { Actor } from "@/platform/session/auth";

function listOrNull<T>(list: readonly T[] | undefined): T[] | null {
  return list === undefined || list.length === 0 ? null : [...new Set(list)];
}

/**
 * One page of the Activity log for the signed-in staff member, newest first. Who sees what
 * is decided by the database from the actor's own staff profile: front desk gets
 * appointments, requests, the schedule and their own sign-ins; an admin gets everything.
 *
 * Fails with `invalid_command` for filters or a cursor the contract refuses (including a
 * search of more than eight words), `unauthorized` for an actor who is not active, onboarded
 * staff, and `unavailable` when the database cannot answer. The search text is passed to the
 * database and nowhere else.
 */
export async function readActivity(
  actor: Actor,
  {
    filters,
    cursor,
    limit = ACTIVITY_PAGE_SIZE,
  }: Readonly<{
    filters: Readonly<ActivityFilters>;
    cursor: Readonly<ActivityCursor>;
    limit?: number;
  }>,
  db?: CallConnection,
): Promise<ActivityPage> {
  const parsedFilters = activityFiltersSchema.safeParse(filters);
  const parsedCursor = activityCursorSchema.safeParse(cursor);
  if (!parsedFilters.success || !parsedCursor.success || !Number.isInteger(limit)) {
    return { ok: false, code: "invalid_command" };
  }
  if (limit < 1 || limit > 100) return { ok: false, code: "invalid_command" };
  const f = parsedFilters.data;
  const query = f.query?.trim() ?? "";
  return call(
    "portal_read_activity",
    {
      p_actor_id: actor.id,
      p_categories: listOrNull(f.categories),
      p_appointment_actions: listOrNull(f.appointmentActions),
      p_provider_id: f.providerId ?? null,
      p_from: f.from ?? null,
      p_to: f.to ?? null,
      p_query: query === "" ? null : query,
      p_before_at: parsedCursor.data?.occurredAt ?? null,
      p_before_id: parsedCursor.data?.id ?? null,
      p_limit: limit,
    },
    activityPageSchema,
    db,
  );
}
