import "server-only";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { refuse } from "@/platform/medplum/command";
import { readMembers } from "@/platform/session/member";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { changeStaff, OPERATOR } from "./staff-command";
import type { Changed } from "./staff-command";
import { invitePerson, resetPerson } from "./staff-steps";

/* How a practice gets its first administrator, and gets its only one back. No screen and no action
   leads here: the operator's tool calls it with credentials it is given for that. The person sets
   up their own password and authenticator from the link they are emailed, like everybody else. */

const administratorSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).regex(ADDRESS_PATTERN),
  displayName: z.string().trim().min(1).max(120),
});

/**
 * Invites the first administrator, or lets the only one start over after losing their
 * authenticator. Where another administrator could do it, this answers `forbidden`.
 */
export async function admitAdministrator(
  input: z.input<typeof administratorSchema>,
): Promise<Changed> {
  const { email, displayName } = administratorSchema.parse(input);
  return changeStaff(
    OPERATOR,
    AUDIT_ACTIONS.STAFF_INVITE,
    { email, displayName, role: "admin" },
    async (state) => {
      const members = await readMembers(state.reader);
      const administrators = members.filter(
        ({ access, onboardedAt, role }) =>
          access.active === true && onboardedAt !== null && role === "admin",
      );
      const only = administrators.at(0);
      if (only === undefined) {
        return invitePerson(state, { email, displayName, role: "admin" }, null);
      }
      return administrators.length === 1 && only.email === email
        ? resetPerson(state, only.id, null)
        : refuse("forbidden");
    },
  );
}
