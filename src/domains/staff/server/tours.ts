import "server-only";

import { z } from "zod";

import { attempt } from "@/platform/database/call";
import type { CallAttempt, CallConnection } from "@/platform/database/call";
import type { Actor } from "@/platform/session/auth";
import type { StaffTour, StaffTourStatus } from "@/platform/session/tours";

/** Records where the staff member is with a tour. The database refuses a tour their role cannot
 * take (42501) and an account that is not active and onboarded (P0002). */
export async function setStaffTour(
  actor: Actor,
  { tour, status }: Readonly<{ tour: StaffTour; status: StaffTourStatus }>,
  db?: CallConnection,
): Promise<CallAttempt<unknown>> {
  return attempt(
    "portal_set_staff_tour",
    { p_user_id: actor.id, p_tour: tour, p_status: status },
    z.unknown(),
    db,
  );
}
