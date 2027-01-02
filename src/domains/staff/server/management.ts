import "server-only";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type {
  ManagementFailure,
  ManagementFailureCode,
  MutationResult,
  RoleResult,
  SetupLinkResult,
} from "@/domains/staff/contract/accounts";
import type { Json, JsonObject } from "@/platform/json";
import { refuse } from "@/platform/medplum/command";
import type { CommandState } from "@/platform/medplum/command";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { accessStateOf, readMember, readMembers, toStaffAccess } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import { STAFF_ROLES } from "@/platform/session/roles";
import type { StaffRole } from "@/platform/session/roles";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { issueSetupLink } from "./setup-links";
import {
  alreadySo,
  changeStaff,
  OPERATOR,
  order,
  readOpenIntent,
  saveAccess,
  withdraw,
} from "./staff-command";
import type { Changed, Decided } from "./staff-command";

/* What an administrator (or the practice's operator for the first/sole admin) does to an account.
   Access taken away is gone immediately; Medplum account-system steps follow via the account worker. */

const isCancelledInvite = (member: Member) =>
  member.onboardedAt === null && member.access.active !== true;

async function invitePerson(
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

async function resetPerson(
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

const administratorSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).regex(ADDRESS_PATTERN),
  displayName: z.string().trim().min(1).max(120),
});

/**
 * Operator-only: invites the first administrator, or resets the sole administrator's sign-in.
 * Where another administrator could do it, answers `forbidden`.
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

const entityIdSchema = z.strictObject({
  id: z.uuid(),
});

const inviteStaffSchema = z.strictObject({
  email: z.string().trim().min(1).max(254).regex(ADDRESS_PATTERN),
  // The invite sheet asks only for an email; the person names themselves when they set up.
  displayName: z.string().trim().min(1).max(120).optional(),
  role: z.enum(STAFF_ROLES),
});

const staffRoleSchema = z.strictObject({
  id: z.uuid(),
  role: z.enum(STAFF_ROLES),
});

function failure(code: ManagementFailureCode, error: string): ManagementFailure {
  return { ok: false, code, error };
}

const EMAIL_TAKEN = "A staff account already uses that email.";
const BUSY = "An earlier change to this account is still being carried out. Try again in a minute.";
const NOT_CONFIRMED = "We couldn't confirm that change. Reload this page to see whether it saved.";
const NOT_FOUND = "Staff account not found.";

/** The sentence for a change that was refused, given what its own screen says when it can't tell. */
function refused(
  code: Extract<Changed, { ok: false }>["code"],
  unavailable: string,
  notFound = NOT_FOUND,
): ManagementFailure {
  if (code === "busy") return failure("conflict", BUSY);
  if (code === "conflict") return failure("conflict", EMAIL_TAKEN);
  if (code === "not_found") return failure("not_found", notFound);
  if (code === "onboarded") {
    return failure("invalid", "That staff member has already completed setup.");
  }
  if (code === "pending") return failure("pending", NOT_CONFIRMED);
  return failure("unavailable", unavailable);
}

async function runStaffAdmin<Parsed, Result>(
  actor: Actor,
  input: Json,
  spec: {
    readonly schema: z.ZodType<Parsed>;
    readonly invalidMessage: string;
    readonly guard?: (parsed: Parsed) => string | null;
    readonly action: string;
    readonly payload: (parsed: Parsed) => JsonObject;
    readonly decide: (state: CommandState, parsed: Parsed) => Promise<Decided>;
    readonly unavailable: string;
    readonly notFound?: string;
    readonly onOk: (
      result: Extract<Changed, { ok: true }>,
      parsed: Parsed,
    ) => Promise<Result> | Result;
  },
): Promise<Result | ManagementFailure> {
  assertAdmin(actor);
  const parsed = spec.schema.safeParse(input);
  if (!parsed.success) return failure("invalid", spec.invalidMessage);
  const blocked = spec.guard?.(parsed.data) ?? null;
  if (blocked !== null) return failure("invalid", blocked);
  const changed = await changeStaff(actor, spec.action, spec.payload(parsed.data), async (state) =>
    spec.decide(state, parsed.data),
  );
  if (!changed.ok) return refused(changed.code, spec.unavailable, spec.notFound);
  return spec.onOk(changed, parsed.data);
}

const ok = (): { readonly ok: true } => ({ ok: true });

export async function inviteAccount(actor: Actor, input: Json): Promise<MutationResult> {
  const details = (parsed: z.output<typeof inviteStaffSchema>) => {
    const email = parsed.email.toLowerCase();
    return {
      email,
      displayName: parsed.displayName ?? email.slice(0, email.indexOf("@")),
      role: parsed.role,
    };
  };
  return runStaffAdmin(actor, input, {
    schema: inviteStaffSchema,
    invalidMessage: "Enter a complete email address and choose a role.",
    action: AUDIT_ACTIONS.STAFF_INVITE,
    payload: details,
    decide: async (state, parsed) => invitePerson(state, details(parsed), actor.id),
    unavailable: "The staff account could not be created.",
    onOk: ok,
  });
}

const PENDING_INVITE_GONE = "Pending staff invitation not found.";

/** Sends the setup link of an invite again. The link sent before it stops working. */
export async function resendInvite(actor: Actor, input: Json): Promise<MutationResult> {
  return runStaffAdmin(actor, input, {
    schema: entityIdSchema,
    invalidMessage: "Choose a valid pending staff invitation.",
    action: "staff.resend",
    payload: ({ id }) => ({ id }),
    unavailable: "The staff invitation could not be renewed.",
    notFound: PENDING_INVITE_GONE,
    onOk: ok,
    decide: async ({ reader, tx, now }, { id }) => {
      const member = await readMember(reader, id);
      if (member?.access.active !== true) return refuse("not_found");
      if (member.onboardedAt !== null) return refuse("onboarded");
      if (member.change !== null) return refuse("busy");
      const change = order(tx, id, { kind: "resend", requestedBy: actor.id, now });
      saveAccess(tx, member, { ...accessStateOf(member), change, setupEmail: null });
      return {
        applied: false,
        audit: {
          action: AUDIT_ACTIONS.STAFF_INVITE,
          effect: "U",
          about: [`Practitioner/${id}`],
          details: { role: member.role, active: true, onboarded: false, resend: true },
        },
      };
    },
  });
}

/**
 * Takes an account's access away, or cancels an invite nobody has accepted. It goes ahead of any
 * other change to the account: nothing is a reason to leave the access in place meanwhile.
 */
export async function deactivateAccount(actor: Actor, input: Json): Promise<MutationResult> {
  return runStaffAdmin(actor, input, {
    schema: entityIdSchema,
    invalidMessage: "Choose a valid staff account.",
    guard: ({ id }) => (id === actor.id ? "You cannot deactivate your own account." : null),
    action: AUDIT_ACTIONS.STAFF_DEACTIVATE,
    payload: ({ id }) => ({ id }),
    unavailable: "The staff account could not be deactivated.",
    onOk: ok,
    decide: async ({ reader, tx, now }, { id }) => {
      const member = await readMember(reader, id);
      if (member === null) return refuse("not_found");
      if (member.access.active !== true) return alreadySo;
      const open = await readOpenIntent(reader, member);
      withdraw(tx, open);
      const invite = member.onboardedAt === null;
      const change = order(tx, id, {
        kind: invite ? "cancel-invite" : "deactivate",
        requestedBy: actor.id,
        now,
        after: open,
      });
      saveAccess(tx, member, {
        ...accessStateOf(member),
        active: false,
        signInsSince: now.toISOString(),
        change,
        setupEmail: null,
      });
      return {
        applied: true,
        audit: {
          action: AUDIT_ACTIONS.STAFF_DEACTIVATE,
          effect: "U",
          about: [`Practitioner/${id}`],
          details: {
            from: true,
            to: false,
            ...(invite ? { onboarded: false, invite_cancelled: true } : {}),
          },
        },
      };
    },
  });
}

/** The role a person has, or the one that is on its way to them. */
export const givenRole = (member: Pick<Member, "change" | "role">): StaffRole =>
  member.change?.role ?? member.role;

/**
 * Gives someone another role. What the new role may not do is gone at once, and the person signs
 * in again; what only the new role may do waits until Medplum has given it to them.
 */
export async function changeRole(actor: Actor, input: Json): Promise<RoleResult> {
  return runStaffAdmin(actor, input, {
    schema: staffRoleSchema,
    invalidMessage: "Choose a valid staff account and role.",
    guard: ({ id, role }) =>
      id === actor.id && role !== "admin" ? "You cannot remove your own admin role." : null,
    action: AUDIT_ACTIONS.STAFF_ROLE,
    payload: ({ id, role }) => ({ id, role }),
    unavailable: "The staff role could not be changed.",
    onOk: ({ applied }) => ({ ok: true, applied }),
    decide: async ({ reader, tx, now }, { id, role }) => {
      const member = await readMember(reader, id);
      if (member?.access.active !== true) return refuse("not_found");
      const from = givenRole(member);
      if (from === role) return alreadySo;
      const open = await readOpenIntent(reader, member);
      if (open !== null && open.kind !== "role" && open.kind !== "password-reset") {
        return refuse("busy");
      }
      withdraw(tx, open);
      const state = accessStateOf(member);
      // An Undo in time: the account system has not heard of the change that is taken back.
      const untouched =
        open?.kind === "role" && open.state === "pending" && open.roleBefore === role;
      const lowered = role === "staff";
      saveAccess(
        tx,
        member,
        untouched
          ? { ...state, role, held: false, change: null }
          : {
              ...state,
              role: lowered ? role : state.role,
              held: lowered || state.held,
              signInsSince: lowered ? now.toISOString() : state.signInsSince,
              change: order(tx, id, {
                kind: "role",
                requestedBy: actor.id,
                now,
                role,
                roleBefore: open?.kind === "role" ? (open.roleBefore ?? from) : from,
                after: open,
              }),
            },
      );
      return {
        applied: untouched || lowered,
        audit: {
          action: AUDIT_ACTIONS.STAFF_ROLE,
          effect: "U",
          about: [`Practitioner/${id}`],
          details: { from, to: role },
        },
      };
    },
  });
}

/**
 * For a lost or stolen authenticator: ends every sign-in, forgets the authenticator and the
 * password, and emails the person a link to set both up again.
 */
export async function resetSignIn(actor: Actor, input: Json): Promise<MutationResult> {
  return runStaffAdmin(actor, input, {
    schema: entityIdSchema,
    invalidMessage: "Choose a valid staff account.",
    guard: ({ id }) =>
      id === actor.id ? "Ask another administrator to reset your own sign-in." : null,
    action: AUDIT_ACTIONS.STAFF_SIGN_IN_RESET,
    payload: ({ id }) => ({ id }),
    decide: async (state, { id }) => resetPerson(state, id, actor.id),
    unavailable: "Their sign-in could not be reset.",
    onOk: ok,
  });
}

const LINK_EXPIRED = "That setup link has expired. Resend it to make a new one.";

/** A fresh setup link for someone whose email did not arrive, to hand over another way. */
export async function copySetupLink(actor: Actor, input: Json): Promise<SetupLinkResult> {
  const UNAVAILABLE = "The setup link could not be made.";
  return runStaffAdmin(actor, input, {
    schema: entityIdSchema,
    invalidMessage: "Choose a valid staff account.",
    action: AUDIT_ACTIONS.STAFF_SETUP_LINK,
    payload: ({ id }) => ({ id }),
    unavailable: UNAVAILABLE,
    notFound: LINK_EXPIRED,
    decide: async ({ reader }, { id }) => {
      const member = await readMember(reader, id);
      if (member?.access.active !== true || member.setupEmail === null) return refuse("not_found");
      if (member.change !== null) return refuse("busy");
      return {
        applied: true,
        audit: {
          action: AUDIT_ACTIONS.STAFF_SETUP_LINK,
          effect: "E",
          about: [`Practitioner/${id}`],
        },
      };
    },
    onOk: async (_changed, { id }) => {
      try {
        const url = await issueSetupLink(id);
        return url === null ? failure("not_found", LINK_EXPIRED) : { ok: true, url };
      } catch {
        return failure("unavailable", UNAVAILABLE);
      }
    },
  });
}
