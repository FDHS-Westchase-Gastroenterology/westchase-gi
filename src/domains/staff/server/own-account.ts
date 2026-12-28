import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type { AuditAction } from "@/domains/activity/contract/audit-actions";
import { connectAs } from "@/platform/medplum/clients";
import { answerCommand } from "@/platform/medplum/command";
import type { CommandActor, CommandState } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import { logFailure } from "@/platform/medplum/failure";
import { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { accessStateOf, readMember, readMembers } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import {
  lastSignInIn,
  readMemberState,
  toMemberState,
  toursIn,
} from "@/platform/session/member-state";
import type { StaffTourRecord } from "@/platform/session/member-state";
import { toursForRole } from "@/platform/session/tours";
import type { StaffTour, StaffTourStatus } from "@/platform/session/tours";

import { order, saveAccess } from "./staff-command";

/* What the portal records about a person's own account as they use it: finishing setup, a new
   password, signing in, and tours. Most of it happens while there is no portal session yet, so it
   takes the id that Medplum vouched for. */

const outcomeSchema = z.enum(["done", "refused", "unavailable"]);
type OwnOutcome = z.output<typeof outcomeSchema>;

type Made = "already" | "refused" | "write";

interface OwnChange {
  readonly actor: CommandActor;
  readonly action: AuditAction;
  readonly subject: string;
  readonly details?: Readonly<Record<string, string>>;
  /** Makes the change, or answers why there is none to make. */
  readonly make: (state: CommandState) => Made | Promise<Made>;
}

/** Runs one of them. An outcome that could not be confirmed counts as not recorded. */
async function changeOwn({
  actor,
  action,
  subject,
  details = {},
  make,
}: OwnChange): Promise<OwnOutcome> {
  return answerCommand(
    {
      identity: "members",
      family: "own-account",
      actor,
      key: randomUUID(),
      intent: intentOf({ label: "staff-command" }, { id: subject }, details, action),
      reply: outcomeSchema,
      allow: (member) => actor.kind === "service" || member !== null,
      refusals: { forbidden: "refused", conflict: "unavailable" },
      decide: async (state) => {
        const made = await make(state);
        if (made !== "write") return { refuse: made === "already" ? "done" : "refused" };
        return {
          answer: "done",
          audit: { action, effect: "U", about: [`Practitioner/${subject}`], details },
        };
      },
    },
    { pending: "unavailable", unavailable: "unavailable" },
  );
}

const self = (id: string): CommandActor => ({ kind: "staff", id });

/** Someone's access as it is now, for the steps that come before a portal session. */
export async function readAccount(memberId: string): Promise<Member | null> {
  return readMember(new FhirReader(await connectAs("members")), memberId);
}

/** The tours someone has been offered, or null when that cannot be read, which starts none. */
export async function readTours(member: Member): Promise<readonly StaffTourRecord[] | null> {
  try {
    return toursIn(await readMemberState(new FhirReader(await connectAs("members")), member.id));
  } catch {
    return null;
  }
}

/** Finishes an invited person's setup, once they have signed in with both factors. */
export const completeOnboarding = async (memberId: string): Promise<OwnOutcome> =>
  changeOwn({
    actor: self(memberId),
    action: AUDIT_ACTIONS.STAFF_ONBOARD,
    subject: memberId,
    make: ({ tx, now, member }) => {
      if (member === null) return "refused";
      if (member.onboardedAt !== null) return "already";
      saveAccess(tx, member, {
        ...accessStateOf(member),
        onboardedAt: now.toISOString(),
        setupEmail: null,
      });
      return "write";
    },
  });

/** Records that someone chose a new password. Every sign-in from before it is over. */
export const recordPasswordReset = async (memberId: string): Promise<OwnOutcome> =>
  changeOwn({
    actor: self(memberId),
    action: AUDIT_ACTIONS.STAFF_PASSWORD_RESET,
    subject: memberId,
    make: ({ tx, now, member }) => {
      if (member === null) return "refused";
      saveAccess(tx, member, {
        ...accessStateOf(member),
        signInsSince: now.toISOString(),
        setupEmail: null,
      });
      return "write";
    },
  });

async function saveMemberState(
  { reader, tx }: Pick<CommandState, "reader" | "tx">,
  memberId: string,
  next: (
    current: Awaited<ReturnType<typeof readMemberState>>,
  ) => Parameters<typeof toMemberState>[1] | null,
): Promise<Made> {
  const state = await readMemberState(reader, memberId);
  const updated = next(state);
  if (updated === null) return "already";
  const resource = toMemberState(memberId, updated, state ?? undefined);
  if (state === null) tx.create({ ...resource, id: undefined });
  else tx.update(state, resource);
  return "write";
}

/** The Activity log's sign-in row, and the time Settings shows. It never fails a sign-in. */
export async function recordSignIn(memberId: string): Promise<void> {
  const recorded = await changeOwn({
    actor: self(memberId),
    action: AUDIT_ACTIONS.AUTH_SIGN_IN,
    subject: memberId,
    make: async (state): Promise<Made> =>
      saveMemberState(state, memberId, (current) => ({
        tours: toursIn(current),
        lastSignInAt: state.now.toISOString(),
      })),
  });
  if (recorded !== "done") console.error("[portal-auth] sign-in audit write failed");
}

/** A reset is for a finished account that nothing else is happening to. */
const mayAskForReset = ({ active, onboardedAt, change }: Member): boolean =>
  active && onboardedAt !== null && change === null;

/**
 * Asks for a reset link to be emailed, when the address belongs to someone who can use one. It
 * says nothing about that to anybody, and runs after the visitor has their answer, so that its
 * length says nothing either.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  try {
    const members = await readMembers(new FhirReader(await connectAs("members")));
    const found = members.find((member) => member.email === email && mayAskForReset(member));
    if (found === undefined) return;
    await changeOwn({
      actor: { kind: "service", name: "password-recovery" },
      action: AUDIT_ACTIONS.STAFF_PASSWORD_RESET_REQUEST,
      subject: found.id,
      make: async ({ reader, tx, now }) => {
        const member = await readMember(reader, found.id);
        if (member === null || !mayAskForReset(member)) return "refused";
        const change = order(tx, member.id, { kind: "password-reset", requestedBy: null, now });
        saveAccess(tx, member, { ...accessStateOf(member), change });
        return "write";
      },
    });
  } catch (error) {
    logFailure("password reset request", error);
  }
}

const TOUR_ACTION = {
  pending: AUDIT_ACTIONS.STAFF_TOUR_RESTART,
  finished: AUDIT_ACTIONS.STAFF_TOUR_COMPLETE,
  skipped: AUDIT_ACTIONS.STAFF_TOUR_DISMISS,
} as const satisfies Record<StaffTourStatus, AuditAction>;

/** Records where the staff member is with a tour, one of those their role may take. */
export const setStaffTour = async (
  actor: Actor,
  { tour, status }: Readonly<{ tour: StaffTour; status: StaffTourStatus }>,
): Promise<OwnOutcome> =>
  changeOwn({
    actor: self(actor.id),
    action: TOUR_ACTION[status],
    subject: actor.id,
    details: { tour },
    make: async (state) => {
      const { member, now } = state;
      if (
        member?.onboardedAt === null ||
        member === null ||
        !toursForRole(member.role).includes(tour)
      ) {
        return "refused";
      }
      return saveMemberState(state, actor.id, (current) => {
        const tours = toursIn(current);
        if (tours.some((record) => record.tour === tour && record.status === status)) return null;
        const record: StaffTourRecord = { tour, status, recordedAt: now.toISOString() };
        return {
          tours: [...tours.filter((other) => other.tour !== tour), record],
          lastSignInAt: lastSignInIn(current),
        };
      });
    },
  });
