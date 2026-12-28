import { z } from "zod";

import { toPatient } from "@/domains/patients/server/patient-record";
import type { PatientRecord } from "@/domains/patients/server/patient-record";
import type { Patient, Stored } from "@/platform/medplum/fhir";
import type { Transaction } from "@/platform/medplum/transaction";

import { legacyId } from "../crosswalk";
import { inSteps, toFormerEvent } from "../engine";
import type { Move, Step, Unit } from "../engine";
import { inGenerations } from "../generations";
import { TABLES } from "../schema";
import type { Row } from "../schema";
import { auditIdsBy } from "./former-audit";

/* Patients, every version of them. The event of a change is written together with the version it
   made: the log finds what a correction changed by the mark both carry. */

const versionSchema = z.object(TABLES.patients.shape).pick({
  name: true,
  date_of_birth: true,
  phone: true,
  email: true,
  archived_at: true,
  created_at: true,
});

type Revision = Row<"patient_revisions">;

function toRecord(row: Revision, { ids, people }: Move): PatientRecord {
  const {
    archived_at: archivedAt,
    date_of_birth: dateOfBirth,
    ...version
  } = versionSchema.parse(row.after_record);
  return {
    name: version.name,
    phone: version.phone,
    email: version.email,
    dateOfBirth,
    archivedAt,
    createdAt: version.created_at,
    version: row.version,
    change: {
      command: row.command,
      requestId: ids.find("Task", row.request_id),
      by: people.author(row.actor_id, row.actor_email),
      at: row.occurred_at,
    },
  };
}

/** Tells the change that made a version of a patient. */
function teller({ source, ids, people }: Move) {
  const audited = auditIdsBy(source.rows("audit_log"), "patients");
  return (tx: Transaction, reference: string, row: Revision, record: PatientRecord): void => {
    const { requestId } = record.change;
    const event = toFormerEvent(audited(row.patient_id, row.version) ?? row.id, {
      actor: people.actor(row.actor_id, row.actor_email),
      audit: {
        action: `patient.${row.command}`,
        effect: row.version === 1 ? "C" : "U",
        about: [reference, ...(requestId === null ? [] : [`Task/${requestId}`])],
        details: {
          version: row.version,
          ...(row.command === "set_archived" ? { archived: record.archivedAt !== null } : {}),
        },
        patientId: ids.get("Patient", row.patient_id),
      },
      at: row.occurred_at,
    });
    tx.create(event);
  };
}

/** The events of the patients' changes alone, to compare them once the patients are there. */
export const patientEvents: Unit = {
  name: "patients' events",
  steps: (move) => {
    const tell = teller(move);
    return inSteps(move.source.rows("patient_revisions"), 200).map((rows): Step => (tx) => {
      for (const row of rows) {
        tell(tx, `Patient/${move.ids.get("Patient", row.patient_id)}`, row, toRecord(row, move));
      }
    });
  },
};

export const patients: Unit = {
  name: "patients",
  steps: (move) => {
    const { source, reader, ids } = move;
    const tell = teller(move);
    const revisions = Map.groupBy(
      source.rows("patient_revisions").toSorted((a, b) => a.version - b.version),
      (row) => row.patient_id,
    );
    const lineages = source.rows("patients").map(({ id }) => {
      const [begun, ...later] = revisions.get(id) ?? [];
      return {
        formerId: id,
        first: (tx: Transaction) => {
          const record = toRecord(begun, move);
          const draft = { ...toPatient(record), identifier: [legacyId(id)], id: undefined };
          const reference = tx.create(draft);
          // Known at once, because the event names the patient too.
          ids.promise("Patient", id, reference);
          tell(tx, reference, begun, record);
          return reference;
        },
        later: later.map((row) => (tx: Transaction, current: Stored<Patient>) => {
          const record = toRecord(row, move);
          tell(tx, tx.update(current, toPatient(record, current)), row, record);
        }),
      };
    });
    return inGenerations<Patient>("Patient", lineages, {
      read: async (wanted) => reader.many("Patient", wanted),
      ids,
      size: 45,
    });
  },
};
