import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { JsonObject } from "@/platform/json";
import { answerWithCode } from "@/platform/medplum/command";
import type { AuditDraft, CommandState } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import { idFrom, isRecord, recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { RECORD } from "@/platform/medplum/names";
import {
  code,
  fields,
  instant,
  integer,
  native,
  orNone,
  orNull,
} from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
import type { FhirReader } from "@/platform/medplum/search";
import type { Transaction } from "@/platform/medplum/transaction";
import type { Actor } from "@/platform/session/auth";
import { ACCOUNT_CHANGES, toStaffAccess } from "@/platform/session/member";
import type { AccessState, AccountChangeKind, Member } from "@/platform/session/member";
import { STAFF_ROLES } from "@/platform/session/roles";
import type { StaffRole } from "@/platform/session/roles";

/* What every change to a staff account shares: the intent record for the account worker, the
   command it runs as, and helpers to update access and order/withdraw intents. */

const INTENT_STATES = ["pending", "processing", "completed", "refused", "withdrawn"] as const;
export type IntentState = (typeof INTENT_STATES)[number];

const intentFields = fields({
  kind: code("change-kind", z.enum(ACCOUNT_CHANGES)),
  state: code("change-state", z.enum(INTENT_STATES)),
  role: orNone(code("change-role", z.enum(STAFF_ROLES))),
  roleBefore: orNone(code("change-role-before", z.enum(STAFF_ROLES))),
  requestedAt: instant("requested-at"),
  attempts: integer("attempts", z.int().nonnegative().catch(0)),
  notBefore: orNull(instant("not-before")),
  memberId: native(z.string()),
  requestedBy: native(z.string().nullable()),
});
type StaffIntent = RecordOf<typeof intentFields>;
export type StoredIntent = StaffIntent & {
  readonly id: string;
  readonly record: Stored<Basic>;
};

export const toIntent = (intent: StaffIntent, current?: Basic): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.staffIntent),
  subject: refTo("Practitioner", intent.memberId),
  ...(intent.requestedBy === null ? {} : { author: refTo("Practitioner", intent.requestedBy) }),
  extension: intentFields.write(intent, current),
});

/** Null for a record that is not a whole intent: nothing is ever done for one of those. */
export function fromIntent(record: Stored<Basic>): StoredIntent | null {
  if (!isRecord(record, RECORD.staffIntent)) return null;
  const intent = intentFields.schema.safeParse({
    ...intentFields.read(record),
    memberId: idFrom(record.subject, "Practitioner"),
    requestedBy: idFrom(record.author, "Practitioner"),
  });
  return intent.success ? { ...intent.data, id: record.id, record } : null;
}

const REFUSALS = ["busy", "conflict", "forbidden", "not_found", "onboarded", "pending"] as const;

const changedSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), applied: z.boolean() }),
  z.object({ ok: z.literal(false), code: z.enum([...REFUSALS, "unavailable"]) }),
]);
export type Changed = z.output<typeof changedSchema>;

/** Nothing to do: the account already is what was asked for. */
export const alreadySo = { refuse: { ok: true, applied: true } } as const;

/** What a step makes of an account: its audit entry, or why nothing changes. */
export type Decided =
  | { readonly refuse: Changed }
  | { readonly applied: boolean; readonly audit: AuditDraft };

/** The practice's operator, whose own tool names an administrator when there is none to ask. */
export const OPERATOR = "operator";

/**
 * One administrator's change to one account. Each says what the account should be, so a change that
 * is sent again after a lost answer does nothing more, and no key has to come from the screen.
 */
export async function changeStaff(
  actor: Actor | typeof OPERATOR,
  action: string,
  input: JsonObject,
  decide: (state: CommandState) => Promise<Decided>,
): Promise<Changed> {
  return answerWithCode({
    identity: "members",
    family: "staff",
    actor: actor === OPERATOR ? { kind: "service", name: actor } : { kind: "staff", id: actor.id },
    key: randomUUID(),
    intent: intentOf(
      { label: "staff-command" },
      actor === OPERATOR ? { id: actor } : actor,
      input,
      action,
    ),
    reply: changedSchema,
    allow: (member) => (actor === OPERATOR ? member === null : member?.role === "admin"),
    refusals: { forbidden: "forbidden", conflict: "unavailable" },
    decide: async (state) => {
      const decided = await decide(state);
      return "refuse" in decided
        ? decided
        : { answer: { ok: true, applied: decided.applied }, audit: decided.audit };
    },
  });
}

/** The open change of a person, as its own record says. */
export async function readOpenIntent(
  reader: FhirReader,
  member: Member,
): Promise<StoredIntent | null> {
  if (member.change === null) return null;
  const record = await reader.read("Basic", member.change.intent);
  return record === null ? null : fromIntent(record);
}

/** Replaces an open change that has not been finished; its worker finds that out and stops. */
export function withdraw(tx: Transaction, intent: StoredIntent | null): void {
  if (intent === null || (intent.state !== "pending" && intent.state !== "processing")) return;
  tx.update(intent.record, toIntent({ ...intent, state: "withdrawn" }, intent.record));
}

/** Writes a person's access record. */
export function saveAccess(
  tx: Transaction,
  member: { readonly id: string; readonly access: Member["access"] },
  state: AccessState,
): void {
  tx.update(member.access, toStaffAccess(member.id, state, member.access));
}

interface AccountOrder {
  readonly kind: AccountChangeKind;
  readonly requestedBy: string | null;
  readonly now: Date;
  readonly role?: StaffRole;
  readonly roleBefore?: StaffRole;
  /** The change this one replaces. While a worker may still be at it, this one waits. */
  readonly after?: StoredIntent | null;
}

/** Asks the account worker for a change, and answers with the mark the access record carries. */
export function order(
  tx: Transaction,
  memberId: string,
  { kind, requestedBy, now, role, roleBefore, after = null }: AccountOrder,
): AccessState["change"] {
  const intent = tx.create({
    ...toIntent({
      kind,
      memberId,
      requestedBy,
      requestedAt: now.toISOString(),
      role: role ?? null,
      roleBefore: roleBefore ?? null,
      state: "pending",
      attempts: 0,
      notBefore: after?.state === "processing" ? after.notBefore : null,
    }),
    id: undefined,
  });
  return { kind, intent, role: role ?? null };
}
