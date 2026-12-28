import "server-only";

import { z } from "zod";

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
import { ACCOUNT_CHANGES } from "@/platform/session/member";
import { STAFF_ROLES } from "@/platform/session/roles";

/* One change to someone's account in Medplum, from the moment it was asked for. The portal writes
   what should happen, together with the access it takes away at once. Only the account worker can
   carry it out, and it writes here how that ended. */

const INTENT_STATES = [
  "pending",
  "processing",
  "completed",
  /** Whoever asked for it had lost the right to by the time it would have been done. */
  "refused",
  /** Taken back, or replaced by a later change, before it was finished. */
  "withdrawn",
] as const;
export type IntentState = (typeof INTENT_STATES)[number];

const intentFields = fields({
  kind: code("change-kind", z.enum(ACCOUNT_CHANGES)),
  state: code("change-state", z.enum(INTENT_STATES)),
  role: orNone(code("change-role", z.enum(STAFF_ROLES))),
  /** The role Medplum still gives them until this is done. */
  roleBefore: orNone(code("change-role-before", z.enum(STAFF_ROLES))),
  requestedAt: instant("requested-at"),
  attempts: integer("attempts", z.int().nonnegative().catch(0)),
  /** The worker leaves it alone until then. */
  notBefore: orNull(instant("not-before")),
  /** The Practitioner it is about. */
  memberId: native(z.string()),
  /** The administrator who asked, or null when the person asked for themselves. */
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
