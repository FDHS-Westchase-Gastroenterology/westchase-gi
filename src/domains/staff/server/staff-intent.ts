import "server-only";

import {
  codeOf,
  extCode,
  extInstant,
  extInteger,
  idFrom,
  instantIn,
  integerIn,
  isRecord,
  otherExtensions,
  recordCode,
  refTo,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { RECORD } from "@/platform/medplum/names";
import { ACCOUNT_CHANGES } from "@/platform/session/member";
import type { AccountChangeKind } from "@/platform/session/member";
import { parseStaffRole } from "@/platform/session/roles";
import type { StaffRole } from "@/platform/session/roles";

/* One change to someone's account in Medplum, from the moment it was asked for. The portal writes
   what should happen, together with the access it takes away at once. Only the account worker can
   carry it out, and it writes here how that ended. */

export const INTENT_STATES = [
  "pending",
  "processing",
  "completed",
  /** Whoever asked for it had lost the right to by the time it would have been done. */
  "refused",
  /** Taken back, or replaced by a later change, before it was finished. */
  "withdrawn",
] as const;
export type IntentState = (typeof INTENT_STATES)[number];

export interface StaffIntent {
  readonly kind: AccountChangeKind;
  /** The Practitioner it is about. */
  readonly memberId: string;
  /** The administrator who asked, or null when the person asked for themselves. */
  readonly requestedBy: string | null;
  readonly requestedAt: string;
  readonly role: StaffRole | null;
  /** The role Medplum still gives them until this is done. */
  readonly roleBefore: StaffRole | null;
  readonly state: IntentState;
  readonly attempts: number;
  /** The worker leaves it alone until then. */
  readonly notBefore: string | null;
}

export type StoredIntent = StaffIntent & {
  readonly id: string;
  readonly record: Stored<Basic>;
};

const EXTENSIONS = [
  "change-kind",
  "change-state",
  "change-role",
  "change-role-before",
  "requested-at",
  "attempts",
  "not-before",
] as const;

export const toIntent = (intent: StaffIntent, current?: Basic): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.staffIntent),
  subject: refTo("Practitioner", intent.memberId),
  ...(intent.requestedBy === null ? {} : { author: refTo("Practitioner", intent.requestedBy) }),
  extension: [
    ...otherExtensions(current, EXTENSIONS),
    ...extCode("change-kind", intent.kind),
    ...extCode("change-state", intent.state),
    ...extCode("change-role", intent.role),
    ...extCode("change-role-before", intent.roleBefore),
    ...extInstant("requested-at", intent.requestedAt),
    ...extInteger("attempts", intent.attempts),
    ...extInstant("not-before", intent.notBefore),
  ],
});

/** Null for a record that is not a whole intent: nothing is ever done for one of those. */
export function fromIntent(record: Stored<Basic>): StoredIntent | null {
  const code = codeOf(record, "change-kind");
  const kind = ACCOUNT_CHANGES.find((each) => each === code);
  const stateCode = codeOf(record, "change-state");
  const state = INTENT_STATES.find((each) => each === stateCode);
  const memberId = idFrom(record.subject, "Practitioner");
  const requestedAt = instantIn(record, "requested-at");
  if (
    !isRecord(record, RECORD.staffIntent) ||
    kind === undefined ||
    state === undefined ||
    memberId === null ||
    requestedAt === null
  ) {
    return null;
  }
  return {
    id: record.id,
    record,
    kind,
    memberId,
    requestedBy: idFrom(record.author, "Practitioner"),
    requestedAt,
    role: parseStaffRole(codeOf(record, "change-role") ?? ""),
    roleBefore: parseStaffRole(codeOf(record, "change-role-before") ?? ""),
    state,
    attempts: integerIn(record, "attempts") ?? 0,
    notBefore: instantIn(record, "not-before"),
  };
}
