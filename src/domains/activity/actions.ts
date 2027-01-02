"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/platform/session/auth";

import type { ActivityCursor, ActivityFilters, ActivityPage } from "./contract/activity-contracts";
import type { ReviewResult } from "./contract/recovery";
import { readActivity } from "./server/activity";
import { reviewCase } from "./server/recovery/recovery";

/* The Activity log's read (issue #357), for the page's filters and its
   infinite scroll. A POST, so the search stays out of addresses and logs;
   nothing here records it. The viewer's role comes from the session inside
   the database, never from the caller. Returns an outcome rather than
   throwing; a signed-out caller gets a 401 throw from requireRole. */
export async function readActivityPage(
  filters: Readonly<ActivityFilters>,
  cursor: Readonly<ActivityCursor>,
): Promise<ActivityPage> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  return readActivity(session, { filters, cursor });
}

/** An administrator has dealt with something nothing can put right any more. */
export async function reviewRecoveryCase(
  input: Readonly<{ caseId: string }>,
): Promise<ReviewResult> {
  const session = await requireRole("admin", { unauthenticated: "throw" });
  const result = await reviewCase(session, input);
  revalidatePath("/admin/audit");
  revalidatePath("/admin");
  return result;
}
