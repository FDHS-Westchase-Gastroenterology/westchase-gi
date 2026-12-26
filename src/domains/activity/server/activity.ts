import "server-only";

import { z } from "zod";

import {
  ACTIVITY_PAGE_SIZE,
  activityCursorSchema,
  activityFiltersSchema,
  activityPageSchema,
} from "@/domains/activity/contract/activity-contracts";
import { checkedCall } from "@/platform/database/checked-call";

function listOrNull<T>(list: readonly T[] | undefined): T[] | null {
  return list === undefined || list.length === 0 ? null : [...new Set(list)];
}

const activityReadInputSchema = z.object({
  filters: activityFiltersSchema,
  cursor: activityCursorSchema,
  limit: z.number().int().min(1).max(100).default(ACTIVITY_PAGE_SIZE),
});

/**
 * One page of the Activity log for the signed-in staff member, newest first. Who sees what
 * is decided by the database from the actor's own staff profile.
 */
export const readActivity = checkedCall({
  name: "portal_read_activity",
  input: activityReadInputSchema,
  args: (actor, { filters: f, cursor, limit }) => {
    const query = f.query?.trim() ?? "";
    return {
      p_actor_id: actor.id,
      p_categories: listOrNull(f.categories),
      p_appointment_actions: listOrNull(f.appointmentActions),
      p_provider_id: f.providerId ?? null,
      p_from: f.from ?? null,
      p_to: f.to ?? null,
      p_query: query === "" ? null : query,
      p_before_at: cursor?.occurredAt ?? null,
      p_before_id: cursor?.id ?? null,
      p_limit: limit,
    };
  },
  reply: activityPageSchema,
});
