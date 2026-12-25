import "server-only";

import { z } from "zod";

import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";

/* What the portal records once someone has set a password. Both run before a portal session
   exists, so they take the verified account's id rather than a signed-in actor. */

/** Finishes an invited account's setup. False when the database did not confirm it. */
export async function completeOnboarding(userId: string, db?: CallConnection): Promise<boolean> {
  const completed = await call(
    "portal_complete_staff_onboarding",
    { p_user_id: userId },
    z.boolean(),
    db,
  );
  return completed === true;
}

/** Records a password reset in the audit log. False when the database did not confirm it. */
export async function recordPasswordReset(userId: string, db?: CallConnection): Promise<boolean> {
  const recorded = await call(
    "portal_record_staff_password_reset",
    { p_user_id: userId },
    z.boolean(),
    db,
  );
  return recorded === true;
}
