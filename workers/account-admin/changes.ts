import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { dropGrant, issueSetupLink, keepGrant } from "@/domains/staff/server/setup-links";
import { readOpenIntent, saveAccess, toIntent } from "@/domains/staff/server/staff-command";
import type { IntentState, StoredIntent } from "@/domains/staff/server/staff-command";
import type { DeliveryOutcome, SendPortalEmail } from "@/platform/email/email";
import { connectAs } from "@/platform/medplum/clients";
import { answerCommand } from "@/platform/medplum/command";
import type { AuditDraft, CommandState } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import type { MedplumConnection } from "@/platform/medplum/connection";
import { logFailure, MedplumFailure } from "@/platform/medplum/failure";
import { FhirReader } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";
import { accessStateOf, readMember, readMembers } from "@/platform/session/member";
import type { AccessState, AccountChangeKind, Member } from "@/platform/session/member";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";

import {
  clearSignIn,
  closeAccount,
  closeUnbound,
  giveRole,
  newGrant,
  openAccount,
  removeAccount,
} from "./account-system";

/* Carries out the account changes that the portal has written down. Each is claimed for a while,
   checked against who asked for it, made in Medplum with steps that can be made twice, and then
   recorded together with the access it leads to. A round that breaks off anywhere leaves a change
   that the next round picks up, and an account that can do no more than it could before. */

/** Longer than every step of one change may take together. */
const LEASE_MS = 2 * 60_000;
/** Minutes until a change that failed is tried again, by how often it has been. */
const RETRY_MINUTES = [1, 2, 5, 15, 30] as const;

/** Changes that only take something away go ahead even when whoever asked has left since. */
const REDUCES: ReadonlySet<AccountChangeKind> = new Set([
  "deactivate",
  "cancel-invite",
  "reset-factor",
]);

/** The kind of link that follows a change. */
const LINK: Readonly<Partial<Record<AccountChangeKind, PasswordAuthFlow>>> = {
  invite: "invite",
  resend: "invite",
  "reset-factor": "recovery",
  "password-reset": "recovery",
};

const minutesFrom = (now: Date, minutes: number) =>
  new Date(now.getTime() + minutes * 60_000).toISOString();

/** Takes a change on, unless somebody else has or it is gone. */
async function claim(
  connection: MedplumConnection,
  intent: StoredIntent,
  now: Date,
): Promise<StoredIntent | null> {
  const tx = new Transaction();
  const claimed = {
    ...intent,
    state: "processing",
    attempts: intent.attempts + 1,
    notBefore: new Date(now.getTime() + LEASE_MS).toISOString(),
  } as const;
  tx.update(intent.record, toIntent(claimed, intent.record));
  try {
    await tx.commit(connection);
  } catch (error) {
    // After an answer that got lost the claim may stand. It runs out by itself.
    if (error instanceof MedplumFailure && error.kind === "precondition") return null;
    throw error;
  }
  return claimed;
}

/** Whether the change may still be made on behalf of whoever asked for it. */
async function isAuthorized(reader: FhirReader, intent: StoredIntent): Promise<boolean> {
  const lowersRole = intent.kind === "role" && intent.role === "staff";
  if (REDUCES.has(intent.kind) || lowersRole || intent.requestedBy === null) return true;
  const requester = await readMember(reader, intent.requestedBy);
  return requester?.active === true && requester.role === "admin";
}

/** Makes the change in Medplum. Every step looks first, so a second time does no harm. */
async function carryOut(reader: FhirReader, member: Member, intent: StoredIntent): Promise<void> {
  const account = { memberId: member.id, email: member.email, displayName: member.displayName };
  switch (intent.kind) {
    case "invite":
      await openAccount(reader, account, member.role);
      break;
    case "role":
      await giveRole(reader, member.id, intent.role ?? member.role);
      break;
    case "deactivate":
      await closeAccount(reader, member.id);
      break;
    case "cancel-invite":
      await removeAccount(reader, member.id);
      break;
    case "reset-factor":
      await clearSignIn(reader, account);
      break;
    case "resend":
    case "password-reset":
      // Nothing changes but the link.
      break;
  }
}

/** Takes back whatever an earlier round may have made of a change that is now refused. */
async function undoTraces(reader: FhirReader, member: Member, intent: StoredIntent): Promise<void> {
  if (intent.kind === "invite") await removeAccount(reader, member.id);
  if (intent.kind === "role") await giveRole(reader, member.id, intent.roleBefore ?? member.role);
}

/** The access a person has once a change is made, or refused. */
function accessAfter(
  member: Member,
  intent: StoredIntent,
  state: IntentState,
  now: Date,
): AccessState {
  const settled: AccessState = { ...accessStateOf(member), change: null, held: false };
  if (state === "refused") {
    return intent.kind === "invite" ? { ...settled, active: false } : settled;
  }
  return {
    ...settled,
    role: intent.kind === "role" ? (intent.role ?? settled.role) : settled.role,
    setupEmail:
      LINK[intent.kind] === undefined
        ? settled.setupEmail
        : { state: "sending", at: now.toISOString() },
  };
}

const recordedSchema = z.enum(["recorded", "replaced", "unavailable"]);
type Recorded = z.output<typeof recordedSchema>;
type Made = "replaced" | "write";

/** One entry in a person's access record, made by this worker. */
async function record(
  memberId: string,
  details: Readonly<Record<string, string>>,
  make: (state: CommandState, member: Member) => Made | Promise<Made>,
): Promise<Recorded> {
  const action = AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME;
  return answerCommand(
    {
      identity: "account-worker",
      family: "account-worker",
      actor: { kind: "service", name: "account-worker" },
      key: randomUUID(),
      intent: intentOf(
        { label: "staff-command" },
        { id: "account-worker" },
        { memberId, ...details },
        action,
      ),
      reply: recordedSchema,
      allow: (member) => member === null,
      refusals: { forbidden: "unavailable", conflict: "unavailable" },
      decide: async (state) => {
        const member = await readMember(state.reader, memberId);
        if (member === null || (await make(state, member)) === "replaced") {
          return { refuse: "replaced" };
        }
        const audit: AuditDraft = {
          action,
          effect: "U",
          about: [`Practitioner/${memberId}`],
          details,
        };
        return { answer: "recorded", audit };
      },
    },
    { pending: "unavailable", unavailable: "unavailable" },
  );
}

/** Records that a change is over, and gives the person the access it leads to. */
const finish = async (
  memberId: string,
  { id, kind }: StoredIntent,
  state: "completed" | "refused",
): Promise<Recorded> =>
  record(memberId, { change: kind, outcome: state }, async ({ reader, tx, now }, member) => {
    const open = await readOpenIntent(reader, member);
    // A later change took this one's place while it was being made, and corrects what it did.
    if (open?.id !== id || open.state === "withdrawn") return "replaced";
    tx.update(open.record, toIntent({ ...open, state, notBefore: null }, open.record));
    saveAccess(tx, member, accessAfter(member, open, state, now));
    return "write";
  });

/** The email that carries a setup link. It names nobody, because an address can be mistyped. */
const SETUP_MESSAGE = {
  invite: {
    purpose: "staff_invite",
    subject: "Set up your Westchase GI portal access",
    before: [
      "You have been invited to the Westchase GI staff portal.",
      "Use this one-time link to choose your password:",
    ],
    after:
      "If the link has expired, ask a portal administrator for a new invitation. If you did not expect this invitation, contact the Westchase GI office directly.",
  },
  recovery: {
    purpose: "password_reset",
    subject: "Reset your Westchase GI portal password",
    before: [
      "Someone asked to reset your password for the Westchase GI staff portal.",
      "Use this one-time link to choose a new one:",
    ],
    after:
      "The link works for one hour. If you did not ask for this, you can ignore this email: your password stays as it is until the link is used. If it keeps happening, tell a portal administrator.",
  },
} as const satisfies Record<PasswordAuthFlow, object>;

async function sendSetupEmail(
  sendEmail: SendPortalEmail,
  message: Readonly<{ flow: PasswordAuthFlow; to: string; link: string; reference: string }>,
): Promise<DeliveryOutcome> {
  const { purpose, subject, before, after } = SETUP_MESSAGE[message.flow];
  const outcome = await sendEmail({
    purpose,
    to: message.to,
    subject,
    text: [...before, message.link, after].join("\n\n"),
    idempotencyKey: `staff-setup/${message.reference}`,
  });
  return outcome.status;
}

/** Emails the link that belongs to a finished change, and records what became of that. */
async function mailLink(
  member: Member,
  intent: StoredIntent,
  flow: PasswordAuthFlow,
  sendEmail: SendPortalEmail,
): Promise<void> {
  const link = await issueSetupLink(member.id);
  const outcome =
    link === null
      ? "failed"
      : await sendSetupEmail(sendEmail, { flow, to: member.email, link, reference: intent.id });
  const details = { change: "setup-email", outcome };
  await record(member.id, details, ({ tx, now }, current) => {
    // Set up in the meantime, or sent again: this message is no longer the one that counts.
    if (current.setupEmail?.state !== "sending") return "replaced";
    saveAccess(tx, current, {
      ...accessStateOf(current),
      setupEmail: { state: outcome, at: now.toISOString() },
    });
    return "write";
  });
}

/** Leaves a change that failed for a later round. */
async function postpone(
  connection: MedplumConnection,
  memberId: string,
  { id, attempts }: StoredIntent,
  now: Date,
): Promise<void> {
  const reader = new FhirReader(connection);
  const member = await readMember(reader, memberId);
  const open = member === null ? null : await readOpenIntent(reader, member);
  if (open?.id !== id || open.state !== "processing") return;
  const minutes = RETRY_MINUTES[Math.min(attempts, RETRY_MINUTES.length) - 1] ?? 1;
  const tx = new Transaction();
  const waiting = { ...open, state: "pending", notBefore: minutesFrom(now, minutes) } as const;
  tx.update(open.record, toIntent(waiting, open.record));
  await tx.commit(connection);
}

async function settle(
  connection: MedplumConnection,
  member: Member,
  intent: StoredIntent,
  sendEmail: SendPortalEmail,
): Promise<boolean> {
  const reader = new FhirReader(connection);
  if (!(await isAuthorized(reader, intent))) {
    await undoTraces(reader, member, intent);
    return (await finish(member.id, intent, "refused")) !== "unavailable";
  }
  await carryOut(reader, member, intent);
  const flow = LINK[intent.kind];
  if (flow === undefined) {
    return (await finish(member.id, intent, "completed")) !== "unavailable";
  }
  const account = { memberId: member.id, email: member.email, displayName: member.displayName };
  await keepGrant(member.id, flow, await newGrant(reader, account));
  const finished = await finish(member.id, intent, "completed");
  if (finished === "recorded") await mailLink(member, intent, flow, sendEmail);
  if (finished === "replaced") await dropGrant(member.id);
  return finished !== "unavailable";
}

/** Looks after the accounts nobody asked about: none may be able to do more than a role may. */
export async function guardAccounts(): Promise<number> {
  const closed = await closeUnbound(new FhirReader(await connectAs("account-worker")));
  if (closed > 0) console.error(JSON.stringify({ alert: "unbound-accounts-closed", closed }));
  return closed;
}

export interface AccountRound {
  /** Changes this round brought to an end. */
  readonly settled: number;
  /** Changes that wait for a later round. */
  readonly waiting: number;
}

/** Carries out every change that is due, the oldest first, until the time is up. */
export async function carryOutChanges({
  sendEmail,
  until,
  now = () => new Date(),
}: Readonly<{
  sendEmail: SendPortalEmail;
  until: number;
  now?: () => Date;
}>): Promise<AccountRound> {
  const connection = await connectAs("account-worker");
  const reader = new FhirReader(connection);
  const changing = (await readMembers(reader)).filter(({ change }) => change !== null);
  const open = await Promise.all(
    changing.map(async (member) => ({ member, intent: await readOpenIntent(reader, member) })),
  );
  const due = open
    .flatMap(({ member, intent }) => (intent === null ? [] : [{ member, intent }]))
    .filter(({ intent }) => (intent.notBefore ?? "") <= now().toISOString())
    .toSorted((a, b) => a.intent.requestedAt.localeCompare(b.intent.requestedAt));
  let settled = 0;
  for (const { member, intent } of due) {
    if (Date.now() + LEASE_MS / 2 > until) break;
    // One account at a time: Medplum counts these requests, and an outage stops them all.
    /* react-doctor-disable-next-line react-doctor/async-await-in-loop */
    const claimed = await claim(connection, intent, now());
    if (claimed !== null) {
      try {
        if (await settle(connection, member, claimed, sendEmail)) settled += 1;
      } catch (error) {
        logFailure(`account change (${intent.kind})`, error);
        await postpone(connection, member.id, claimed, now()).catch((late: unknown) => {
          logFailure("account change retry", late);
        });
      }
    }
  }
  return { settled, waiting: open.length - settled };
}
