import { z } from "zod";

import { REQUEST_FIELD_LIMITS } from "@/domains/requests/contract/intake";
import type { RequestState } from "@/domains/requests/contract/workflow";
import type { AppointmentStatus } from "@/domains/scheduling/contract/commands";
import {
  commandInput,
  dateSchema,
  failureSchema,
  outcome,
  versionSchema,
} from "@/platform/contract";
import type { Person, ReadOutcome } from "@/platform/contract";
import { isMailbox } from "@/platform/text/mailbox";

const patientFieldsSchema = z.strictObject({
  name: z.string().trim().min(1).max(REQUEST_FIELD_LIMITS.name),
  dateOfBirth: dateSchema.nullable().default(null),
  phone: z
    .string()
    .trim()
    .min(1)
    .max(REQUEST_FIELD_LIMITS.phone)
    .refine((phone) => phone.replace(/\D/g, "").length >= 10)
    .nullable()
    .default(null),
  email: z
    .string()
    .trim()
    .max(REQUEST_FIELD_LIMITS.email)
    .refine(isMailbox)
    .nullable()
    .default(null),
});

const existingPatient = { patientId: z.uuid(), expectedVersion: versionSchema };

const patientCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("create"),
    patient: patientFieldsSchema,
    requestId: z.uuid().nullable().default(null),
  }),
  z.strictObject({ kind: z.literal("update"), ...existingPatient, patient: patientFieldsSchema }),
  z.strictObject({ kind: z.literal("set_archived"), ...existingPatient, archived: z.boolean() }),
  z.strictObject({ kind: z.literal("link_request"), ...existingPatient, requestId: z.uuid() }),
  z.strictObject({ kind: z.literal("unlink_request"), ...existingPatient, requestId: z.uuid() }),
]);

export const patientCommandInputSchema = commandInput(patientCommandSchema);
export type PatientCommandInput = z.input<typeof patientCommandInputSchema>;

const PATIENT_FAILURE_CODES = [
  "invalid_command",
  "unauthorized",
  "forbidden",
  "not_found",
  "request_not_found",
  "request_link_conflict",
  "patient_archived",
  "stale_version",
  "idempotency_conflict",
  "unchanged",
  /** It may or may not have been saved; the same command with the same key finds out. */
  "pending",
  "unavailable",
] as const;

const patientFailureSchema = failureSchema(PATIENT_FAILURE_CODES);

export const patientCommandOutcomeSchema = outcome(patientFailureSchema, {
  patientId: z.uuid(),
  version: versionSchema,
});
export type PatientCommandOutcome = z.infer<typeof patientCommandOutcomeSchema>;

export const patientSearchInputSchema = z.strictObject({
  query: z.string().trim().max(254).default(""),
  archived: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(50),
  after: z
    .strictObject({ name: z.string().min(1).max(120), id: z.uuid() })
    .nullable()
    .default(null),
});

type PatientFailureCode = (typeof PATIENT_FAILURE_CODES)[number];
type PatientOutcome<Ok extends object> = ReadOutcome<Ok, PatientFailureCode>;

export const patientRevisionCommandSchema = z.enum([
  "create",
  "update",
  "set_archived",
  "link_request",
  "unlink_request",
]);

export interface PatientSummary {
  readonly id: string;
  readonly name: string;
  readonly dateOfBirth: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly archivedAt: string | null;
  readonly version: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type PatientSearchOutcome = PatientOutcome<{
  readonly total: number;
  readonly patients: readonly PatientSummary[];
  readonly next: { readonly name: string; readonly id: string } | null;
}>;

export interface PatientRevision {
  readonly id: string;
  readonly version: string;
  readonly command: z.output<typeof patientRevisionCommandSchema>;
  readonly before: PatientSummary | null;
  readonly after: PatientSummary;
  readonly requestId: string | null;
  readonly actor: Person;
  readonly occurredAt: string;
}

interface PatientLinkedRequest {
  readonly requestId: string;
  readonly linkedAt: string;
  readonly linkedBy: string | null;
  readonly receivedAt: string;
  readonly state: RequestState;
}

export const patientReadInputSchema = z.strictObject({
  patientId: z.uuid(),
  historyBefore: z.string().min(1).max(64).nullable().default(null),
  linksAfter: z.uuid().nullable().default(null),
});

export interface PatientVisit {
  readonly id: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: AppointmentStatus;
  readonly version: string;
  readonly sourceRequestId: string | null;
  readonly providerId: string;
  readonly providerName: string;
  readonly locationId: string;
  readonly locationName: string;
  readonly appointmentTypeId: string;
  readonly appointmentTypeName: string;
}

export type PatientReadOutcome = PatientOutcome<{
  readonly patient: PatientSummary;
  readonly history: {
    readonly items: readonly PatientRevision[];
    readonly total: number;
    readonly next: string | null;
  };
  readonly requests: {
    readonly items: readonly PatientLinkedRequest[];
    readonly total: number;
    readonly nextRequestId: string | null;
  };
  readonly appointments: { readonly items: readonly PatientVisit[]; readonly total: number };
}>;

export const findPeopleInputSchema = z.strictObject({
  query: z.string().max(254),
  limit: z.number().int().min(1).max(50).default(20),
});

export type PersonStanding =
  | {
      readonly kind: "appointment";
      readonly when: "today" | "next";
      readonly appointmentId: string;
      readonly startsAt: string;
      readonly status: AppointmentStatus;
      readonly providerName: string;
      readonly locationName: string;
    }
  | {
      readonly kind: "request";
      readonly requestId: string;
      readonly requestStatus: RequestState;
      readonly followUpAt: string | null;
      readonly appointmentAt: string | null;
    }
  | { readonly kind: "none"; readonly lastVisitAt: string | null };

export interface FoundPerson {
  readonly kind: "patient" | "request";
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly status: PersonStanding;
}

export type FindPeopleOutcome = PatientOutcome<{
  readonly anyone: boolean;
  readonly total: number;
  readonly people: readonly FoundPerson[];
}>;
