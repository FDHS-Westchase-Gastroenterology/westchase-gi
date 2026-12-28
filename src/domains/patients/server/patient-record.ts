import "server-only";

import { z } from "zod";

import { patientRevisionCommandSchema } from "@/domains/patients/contract";
import type { PatientSummary } from "@/domains/patients/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeOf,
  extBoolean,
  extCode,
  extensionOf,
  extGroup,
  extInstant,
  extInteger,
  extReference,
  instantIn,
  integerIn,
  otherExtensions,
  referenceIn,
} from "@/platform/medplum/fhir";
import type { Patient, Stored } from "@/platform/medplum/fhir";
import { extensionUrl } from "@/platform/medplum/names";
import { authorIn, authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";
import { digitsOf, nameKey } from "@/platform/text/search-key";

/* A patient as a `Patient`. The record holds what staff wrote; every version of it says which
   command made it, by whom and when, so the server's own history is the record's history. */

export interface PatientFields {
  readonly name: string;
  readonly dateOfBirth: string | null;
  readonly phone: string | null;
  readonly email: string | null;
}

export interface PatientChange {
  readonly command: z.output<typeof patientRevisionCommandSchema>;
  /** The appointment request it linked or unlinked. */
  readonly requestId: string | null;
  readonly by: Author;
  readonly at: string;
}

export interface PatientRecord extends PatientFields {
  readonly version: number;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  /** What made this version. */
  readonly change: PatientChange;
}

export interface StoredPatient extends PatientRecord {
  readonly id: string;
  readonly resource: Stored<Patient>;
}

const OWN = ["record-version", "archived-at", "created-at", "record-change"] as const;

/** Marks a second form of a name or number that is there to be found by and is never shown. */
const SEARCH_FORM = extBoolean("search-form", true);
const isShown = (element: Parameters<typeof extensionOf>[0]) =>
  extensionOf(element, "search-form") === undefined;

/** The Patient that holds a record, keeping whatever else its last version carried. */
export function toPatient(record: PatientRecord, current?: Patient): Patient {
  const { name, phone, email, dateOfBirth, change } = record;
  const { birthDate: _birthDate, ...kept } = current ?? {};
  const key = nameKey(name);
  const digits = phone === null ? null : digitsOf(phone);
  return {
    ...kept,
    resourceType: "Patient",
    active: record.archivedAt === null,
    name: [
      { use: "official", text: name },
      ...(key === "" || key === name.toLowerCase()
        ? []
        : [{ text: key, extension: [...SEARCH_FORM] }]),
    ],
    telecom: [
      ...(phone === null ? [] : [{ system: "phone" as const, value: phone }]),
      ...(digits === null || digits === phone
        ? []
        : [{ system: "phone" as const, value: digits, extension: [...SEARCH_FORM] }]),
      ...(email === null ? [] : [{ system: "email" as const, value: email }]),
    ],
    ...(dateOfBirth === null ? {} : { birthDate: dateOfBirth }),
    extension: [
      ...otherExtensions(current, OWN),
      ...extInteger("record-version", record.version),
      ...extInstant("archived-at", record.archivedAt),
      ...extInstant("created-at", record.createdAt),
      extGroup("record-change", [
        ...extCode("command", change.command),
        ...extReference("request", "Task", change.requestId),
        ...extInstant("at", change.at),
        { url: extensionUrl("by"), valueReference: authorRef(change.by) },
      ]),
    ],
  };
}

const recordSchema = z.object({
  name: z.string().min(1),
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
  change: z.object({
    command: patientRevisionCommandSchema,
    requestId: z.string().nullable(),
    at: z.iso.datetime(),
    by: z.union([z.object({ id: z.string() }), z.object({ email: z.string() })]),
  }),
});

/** The patient a record holds. One that does not read is an incident, never a patient left out. */
export function fromPatient(patient: Stored<Patient>): StoredPatient {
  const contact = (system: "email" | "phone") =>
    patient.telecom?.find((point) => point.system === system && isShown(point))?.value ?? null;
  const change = extensionOf(patient, "record-change");
  const parsed = recordSchema.safeParse({
    name: patient.name?.find((name) => isShown(name))?.text,
    version: integerIn(patient, "record-version"),
    createdAt: instantIn(patient, "created-at"),
    change: {
      command: codeOf(change, "command"),
      requestId: referenceIn(change, "request", "Task"),
      at: instantIn(change, "at"),
      by: authorIn(extensionOf(change, "by")?.valueReference),
    },
  });
  const archivedAt = instantIn(patient, "archived-at");
  // Search reads `active` and the app reads the date, so the two may never disagree.
  if (!parsed.success || patient.active !== (archivedAt === null)) {
    throw new MedplumFailure("integrity");
  }
  return {
    ...parsed.data,
    id: patient.id,
    resource: patient,
    dateOfBirth: patient.birthDate ?? null,
    phone: contact("phone"),
    email: contact("email"),
    archivedAt,
  };
}

export const toSummary = (patient: StoredPatient): PatientSummary => ({
  id: patient.id,
  name: patient.name,
  dateOfBirth: patient.dateOfBirth,
  phone: patient.phone,
  email: patient.email,
  archivedAt: patient.archivedAt,
  version: String(patient.version),
  createdAt: patient.createdAt,
  updatedAt: patient.change.at,
});
