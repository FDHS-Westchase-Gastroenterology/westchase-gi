import { z } from "zod";

import { STAFF_ROLES } from "@/platform/session/roles";
import { versionSchema } from "@/platform/version";

const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const recordKind = z.enum(["note", "document_reference"]);
export const clinicalStatusSchema = z.enum(["draft", "signed", "entered_in_error"]);
/** The commands that make a new version of a record. */
export const CLINICAL_CHANGES = [
  "create",
  "update_draft",
  "sign",
  "amend",
  "enter_in_error",
] as const;
const contentFields = {
  title: z.string().trim().min(1).max(120),
  serviceDate: z.iso
    .date()
    .refine((date) => !date.startsWith("0000-"))
    .nullable()
    .default(null),
};
export const clinicalContentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("note"), ...contentFields, noteText: z.string().max(20000) }),
  z.strictObject({
    kind: z.literal("document_reference"),
    ...contentFields,
    documentSource: z.string().trim().min(1).max(120),
    documentReference: z.string().trim().min(1).max(200),
    documentSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable()
      .default(null),
  }),
]);
const existingRecord = { recordId: z.uuid(), expectedVersion: versionSchema };
export const clinicalCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("create"),
    patientId: z.uuid(),
    appointmentId: z.uuid().nullable().default(null),
    content: clinicalContentSchema,
  }),
  z.strictObject({
    kind: z.literal("update_draft"),
    ...existingRecord,
    content: clinicalContentSchema,
  }),
  z.strictObject({ kind: z.literal("sign"), ...existingRecord }),
  z.strictObject({ kind: z.literal("amend"), ...existingRecord, content: clinicalContentSchema }),
  z.strictObject({
    kind: z.literal("enter_in_error"),
    ...existingRecord,
    reason: z.string().trim().min(1).max(500),
  }),
  z.strictObject({
    kind: z.literal("set_signer"),
    userId: z.uuid(),
    /** The version a signer list gave, which is `0` for a person who was never asked about. */
    expectedVersion: versionSchema,
    enabled: z.boolean(),
  }),
]);
export const clinicalCommandInputSchema = z.strictObject({
  idempotencyKey: z.uuid(),
  command: clinicalCommandSchema,
});
export type ClinicalCommandInput = z.input<typeof clinicalCommandInputSchema>;

export const clinicalListInputSchema = z.strictObject({
  patientId: z.uuid(),
  query: z.string().trim().max(120).default(""),
  status: clinicalStatusSchema.nullable().default(null),
  kind: recordKind.nullable().default(null),
  limit: z.number().int().min(1).max(100).default(50),
  after: z.strictObject({ createdAt: timestamp, id: z.uuid() }).nullable().default(null),
});

export const clinicalReadInputSchema = z.strictObject({
  recordId: z.uuid(),
  beforeVersion: versionSchema.nullable().default(null),
});

export const clinicalSignersInputSchema = z.strictObject({
  afterUserId: z.uuid().nullable().default(null),
  limit: z.number().int().min(1).max(100).default(100),
});

export const CLINICAL_FAILURE_CODES = [
  "invalid_command",
  "invalid_query",
  "unauthorized",
  "forbidden",
  "unavailable",
  "patient_not_found",
  "not_found",
  "appointment_patient_mismatch",
  "staff_unavailable",
  "stale_version",
  "idempotency_conflict",
  "signing_not_enabled",
  "not_record_author",
  "record_not_draft",
  "record_not_signed",
  "amendment_exists",
  "amendment_source_changed",
  "empty_note",
  "already_entered_in_error",
  "pending",
] as const;
export const clinicalFailureSchema = z.object({
  ok: z.literal(false),
  code: z.enum(CLINICAL_FAILURE_CODES),
  currentVersion: versionSchema.optional(),
});
export const clinicalCommandOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    entity: z.literal("record"),
    id: z.uuid(),
    patientId: z.uuid(),
    version: versionSchema,
  }),
  z.object({
    ok: z.literal(true),
    entity: z.literal("signer"),
    id: z.uuid(),
    version: versionSchema,
  }),
  clinicalFailureSchema,
]);
/** Who did something. Work from before the move to Medplum may name someone without an account. */
const person = z.object({ id: z.uuid().nullable(), email: z.string() });
export const clinicalSummarySchema = z.object({
  id: z.uuid(),
  patientId: z.uuid(),
  appointmentId: z.uuid().nullable(),
  kind: recordKind,
  title: z.string(),
  serviceDate: z.iso.date().nullable(),
  status: clinicalStatusSchema,
  amendsId: z.uuid().nullable(),
  amendsVersion: versionSchema.nullable(),
  version: versionSchema,
  author: person,
  signature: person.extend({ at: timestamp }).nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  updatedBy: z.uuid().nullable(),
});
const correction = { errorReason: z.string().nullable() };
export const clinicalRecordSchema = z.discriminatedUnion("kind", [
  clinicalSummarySchema.extend({
    kind: z.literal("note"),
    noteText: z.string(),
    document: z.null(),
    ...correction,
  }),
  clinicalSummarySchema.extend({
    kind: z.literal("document_reference"),
    noteText: z.null(),
    document: z.object({
      source: z.string(),
      reference: z.string(),
      sha256: z.string().nullable(),
    }),
    ...correction,
  }),
]);
export const clinicalRevisionSchema = z.object({
  id: z.uuid(),
  recordId: z.uuid(),
  version: versionSchema,
  command: z.enum(CLINICAL_CHANGES),
  before: clinicalRecordSchema.nullable(),
  after: clinicalRecordSchema,
  actor: person,
  occurredAt: timestamp,
});
export const clinicalHistorySchema = z.object({
  items: z.array(clinicalRevisionSchema),
  total: count,
  nextVersion: versionSchema.nullable(),
});
export const clinicalListOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    patientId: z.uuid(),
    canSign: z.boolean(),
    total: count,
    records: z.array(clinicalSummarySchema),
    next: z.object({ createdAt: timestamp, id: z.uuid() }).nullable(),
  }),
  clinicalFailureSchema,
]);
export const clinicalReadOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    record: clinicalRecordSchema,
    canSign: z.boolean(),
    history: clinicalHistorySchema,
  }),
  clinicalFailureSchema,
]);
export const clinicalSignerSchema = z.object({
  userId: z.uuid(),
  email: z.string(),
  displayName: z.string().nullable(),
  role: z.enum(STAFF_ROLES),
  active: z.boolean(),
  onboardedAt: timestamp.nullable(),
  enabled: z.boolean(),
  version: versionSchema,
  configuredBy: z.uuid().nullable(),
  configuredAt: timestamp.nullable(),
});
export const clinicalSignersOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    total: count,
    signers: z.array(clinicalSignerSchema),
    nextUserId: z.uuid().nullable(),
  }),
  clinicalFailureSchema,
]);
export type ClinicalContent = z.output<typeof clinicalContentSchema>;
export type ClinicalSummary = z.output<typeof clinicalSummarySchema>;
export type ClinicalCommandOutcome = z.output<typeof clinicalCommandOutcomeSchema>;
export type ClinicalListOutcome = z.output<typeof clinicalListOutcomeSchema>;
export type ClinicalReadOutcome = z.output<typeof clinicalReadOutcomeSchema>;
export type ClinicalSignersOutcome = z.output<typeof clinicalSignersOutcomeSchema>;
