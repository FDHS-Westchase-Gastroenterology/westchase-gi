import { z } from "zod";

import {
  commandInput,
  dateSchema,
  failureSchema,
  timestampSchema,
  versionSchema,
} from "@/platform/contract";
import type { Person, ReadOutcome } from "@/platform/contract";
import type { StaffRole } from "@/platform/session/roles";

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
  serviceDate: dateSchema.nullable().default(null),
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
const clinicalCommandSchema = z.discriminatedUnion("kind", [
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
export const clinicalCommandInputSchema = commandInput(clinicalCommandSchema);
export type ClinicalCommandInput = z.input<typeof clinicalCommandInputSchema>;

export const clinicalListInputSchema = z.strictObject({
  patientId: z.uuid(),
  query: z.string().trim().max(120).default(""),
  status: clinicalStatusSchema.nullable().default(null),
  kind: recordKind.nullable().default(null),
  limit: z.number().int().min(1).max(100).default(50),
  after: z.strictObject({ createdAt: timestampSchema, id: z.uuid() }).nullable().default(null),
});

export const clinicalReadInputSchema = z.strictObject({
  recordId: z.uuid(),
  beforeVersion: versionSchema.nullable().default(null),
});

export const clinicalSignersInputSchema = z.strictObject({
  afterUserId: z.uuid().nullable().default(null),
  limit: z.number().int().min(1).max(100).default(100),
});

const CLINICAL_FAILURE_CODES = [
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
const clinicalFailureSchema = failureSchema(CLINICAL_FAILURE_CODES);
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
type ClinicalFailureCode = (typeof CLINICAL_FAILURE_CODES)[number];
type ClinicalOutcome<Ok extends object> = ReadOutcome<Ok, ClinicalFailureCode>;
type ClinicalStatus = z.output<typeof clinicalStatusSchema>;
type ClinicalChange = (typeof CLINICAL_CHANGES)[number];

export interface ClinicalSummary {
  readonly id: string;
  readonly patientId: string;
  readonly appointmentId: string | null;
  readonly kind: "note" | "document_reference";
  readonly title: string;
  readonly serviceDate: string | null;
  readonly status: ClinicalStatus;
  readonly amendsId: string | null;
  readonly amendsVersion: string | null;
  readonly version: string;
  readonly author: Person;
  readonly signature: (Person & { readonly at: string }) | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
}

export type ClinicalRecord =
  | (ClinicalSummary & {
      readonly kind: "note";
      readonly noteText: string;
      readonly document: null;
      readonly errorReason: string | null;
    })
  | (ClinicalSummary & {
      readonly kind: "document_reference";
      readonly noteText: null;
      readonly document: {
        readonly source: string;
        readonly reference: string;
        readonly sha256: string | null;
      };
      readonly errorReason: string | null;
    });

export interface ClinicalRevision {
  readonly id: string;
  readonly recordId: string;
  readonly version: string;
  readonly command: ClinicalChange;
  readonly before: ClinicalRecord | null;
  readonly after: ClinicalRecord;
  readonly actor: Person;
  readonly occurredAt: string;
}

interface ClinicalSigner {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly role: StaffRole;
  readonly active: boolean;
  readonly onboardedAt: string | null;
  readonly enabled: boolean;
  readonly version: string;
  readonly configuredBy: string | null;
  readonly configuredAt: string | null;
}

export type ClinicalContent = z.output<typeof clinicalContentSchema>;
export type ClinicalCommandOutcome = z.output<typeof clinicalCommandOutcomeSchema>;
export type ClinicalListOutcome = ClinicalOutcome<{
  readonly patientId: string;
  readonly canSign: boolean;
  readonly total: number;
  readonly records: readonly ClinicalSummary[];
  readonly next: { readonly createdAt: string; readonly id: string } | null;
}>;
export type ClinicalReadOutcome = ClinicalOutcome<{
  readonly record: ClinicalRecord;
  readonly canSign: boolean;
  readonly history: {
    readonly items: readonly ClinicalRevision[];
    readonly total: number;
    readonly nextVersion: string | null;
  };
}>;
export type ClinicalSignersOutcome = ClinicalOutcome<{
  readonly total: number;
  readonly signers: readonly ClinicalSigner[];
  readonly nextUserId: string | null;
}>;
