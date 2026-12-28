import "server-only";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { refuse } from "@/platform/medplum/command";
import type { CommandState } from "@/platform/medplum/command";
import { accessStateOf, readMember, readMembers, toStaffAccess } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import type { StaffRole } from "@/platform/session/roles";

import { order, readOpenIntent, saveAccess, withdraw } from "./staff-command";
import type { Decided } from "./staff-command";

/* The two steps that give somebody a way in, which an administrator takes in Settings and the
   practice's operator takes when there is no administrator to ask. */

/** An invite nobody accepted that was cancelled: its address can be invited again. */
const isCancelledInvite = (member: Member) =>
  member.onboardedAt === null && member.access.active !== true;

/** Invites somebody new, and asks the account worker for their account and their setup link. */
export async function invitePerson(
  { reader, tx, now }: CommandState,
  { email, displayName, role }: { email: string; displayName: string; role: StaffRole },
  requestedBy: string | null,
): Promise<Decided> {
  const members = await readMembers(reader);
  if (members.some((member) => member.email === email && !isCancelledInvite(member))) {
    return refuse("conflict");
  }
  const memberId = tx.create({
    resourceType: "Practitioner",
    active: true,
    name: [{ text: displayName }],
    telecom: [{ system: "email", use: "work", value: email }],
  });
  const change = order(tx, memberId, { kind: "invite", requestedBy, now, role });
  const access = tx.create({
    ...toStaffAccess(memberId, {
      role,
      active: true,
      held: false,
      onboardedAt: null,
      signInsSince: null,
      change,
      setupEmail: null,
    }),
    period: { start: now.toISOString() },
    id: undefined,
  });
  return {
    applied: false,
    audit: {
      action: AUDIT_ACTIONS.STAFF_INVITE,
      effect: "C",
      about: [memberId, access],
      details: { role, active: true, onboarded: false },
    },
  };
}

/** Ends every sign-in of somebody and has the account worker email them a link to start over. */
export async function resetPerson(
  { reader, tx, now }: CommandState,
  id: string,
  requestedBy: string | null,
): Promise<Decided> {
  const member = await readMember(reader, id);
  if (member?.access.active !== true || member.onboardedAt === null) return refuse("not_found");
  const open = await readOpenIntent(reader, member);
  if (open !== null && open.kind !== "password-reset") return refuse("busy");
  withdraw(tx, open);
  const change = order(tx, id, { kind: "reset-factor", requestedBy, now, after: open });
  saveAccess(tx, member, {
    ...accessStateOf(member),
    held: true,
    signInsSince: now.toISOString(),
    change,
    setupEmail: null,
  });
  return {
    applied: true,
    audit: {
      action: AUDIT_ACTIONS.STAFF_SIGN_IN_RESET,
      effect: "U",
      about: [`Practitioner/${id}`],
    },
  };
}
