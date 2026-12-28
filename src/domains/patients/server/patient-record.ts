import "server-only";

import { z } from "zod";

import { patientRevisionCommandSchema } from "@/domains/patients/contract";
import type { PatientSummary } from "@/domains/patients/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { Patient, Stored } from "@/platform/medplum/fhir";
import {
  code,
  fields,
  group,
  instant,
  native,
  orNull,
  reference,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
import { nameForms, phoneForms, shown } from "@/platform/medplum/search-form";
import { author } from "@/platform/session/member";

/* A patient as a `Patient`. The record holds what staff wrote; every version of it says which
   command made it, by whom and when, so the server's own history is the record's history. */

const patientFields = fields({
  name: native(z.string().min(1)),
  dateOfBirth: native(z.string().nullable()),
  phone: native(z.string().nullable()),
  email: native(z.string().nullable()),
  version: version("record-version"),
  archivedAt: orNull(instant("archived-at")),
  createdAt: instant("created-at"),
  /** What made this version. */
  change: group(
    "record-change",
    fields({
      command: code("command", patientRevisionCommandSchema),
      /** The appointment request it linked or unlinked. */
      requestId: orNull(reference("request", "Task")),
      at: instant("at"),
      by: author("by"),
    }),
  ),
});
export type PatientRecord = RecordOf<typeof patientFields>;

export interface StoredPatient extends PatientRecord {
  readonly id: string;
  readonly resource: Stored<Patient>;
}

/** The Patient that holds a record, keeping whatever else its last version carried. */
export function toPatient(record: PatientRecord, current?: Patient): Patient {
  const { name, phone, email, dateOfBirth } = record;
  const { birthDate: _birthDate, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "Patient",
    active: record.archivedAt === null,
    name: nameForms(name),
    telecom: [
      ...(phone === null ? [] : phoneForms(phone)),
      ...(email === null ? [] : [{ system: "email" as const, value: email }]),
    ],
    ...(dateOfBirth === null ? {} : { birthDate: dateOfBirth }),
    extension: patientFields.write(record, current),
  };
}

/** The patient a record holds. One that does not read is an incident, never a patient left out. */
export function fromPatient(patient: Stored<Patient>): StoredPatient {
  const contact = (system: "email" | "phone") =>
    shown(patient.telecom?.filter((point) => point.system === system))?.value ?? null;
  const record = whole(patientFields.schema, {
    ...patientFields.read(patient),
    name: shown(patient.name)?.text,
    dateOfBirth: patient.birthDate ?? null,
    phone: contact("phone"),
    email: contact("email"),
  });
  // Search reads `active` and the app reads the date, so the two may never disagree.
  if (patient.active !== (record.archivedAt === null)) throw new MedplumFailure("integrity");
  return { ...record, id: patient.id, resource: patient };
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
