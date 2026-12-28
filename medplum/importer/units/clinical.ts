import { z } from "zod";

import type { ClinicalContent } from "@/domains/clinical/contract";
import { toDocument } from "@/domains/clinical/server/clinical-record";
import type { ClinicalRecord } from "@/domains/clinical/server/clinical-record";
import { toSignerGrant } from "@/domains/clinical/server/signers";
import type { DocumentReference, Stored } from "@/platform/medplum/fhir";
import type { Transaction } from "@/platform/medplum/transaction";

import { legacyId } from "../crosswalk";
import { inSteps, inTimeOrder } from "../engine";
import type { Move, Step, Unit } from "../engine";
import { inGenerations } from "../generations";
import { TABLES } from "../schema";
import type { Row } from "../schema";

/* Clinical notes and documents, every version of them, with their signatures as they were given,
   and who may sign. */

const versionSchema = z.object(TABLES.patient_clinical_records.shape);

function contentOf(row: z.output<typeof versionSchema>): ClinicalContent {
  const { title, service_date: serviceDate } = row;
  return row.record_kind === "note"
    ? { kind: row.record_kind, title, serviceDate, noteText: row.note_text ?? "" }
    : {
        kind: row.record_kind,
        title,
        serviceDate,
        documentSource: row.document_source ?? "",
        documentReference: row.document_reference ?? "",
        documentSha256: row.document_sha256,
      };
}

function toRecord(
  revision: Row<"patient_clinical_revisions">,
  { ids, people }: Move,
): ClinicalRecord {
  const row = versionSchema.parse(revision.after_record);
  return {
    patientId: ids.get("Patient", row.patient_id),
    appointmentId: row.appointment_id === null ? null : ids.get("Appointment", row.appointment_id),
    content: contentOf(row),
    status: row.status,
    amends:
      row.amends_id === null || row.amends_version === null
        ? null
        : { id: ids.get("DocumentReference", row.amends_id), version: row.amends_version },
    version: revision.version,
    author: people.author(row.author_id, row.author_email),
    signature:
      row.signed_at === null
        ? null
        : { by: people.author(row.signed_by, row.signed_by_email), at: row.signed_at },
    errorReason: row.error_reason,
    createdAt: row.created_at,
    change: {
      command: revision.command,
      by: people.author(revision.actor_id, revision.actor_email),
      at: revision.occurred_at,
    },
  };
}

/** Records in an order in which none comes before the one it amends. */
function parentsFirst(
  rows: readonly Row<"patient_clinical_records">[],
): readonly Row<"patient_clinical_records">[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const placed = new Set<string>();
  const place = (row: Row<"patient_clinical_records">): readonly (typeof row)[] => {
    if (placed.has(row.id)) return [];
    placed.add(row.id);
    const parent = byId.get(row.amends_id ?? "");
    return [...(parent === undefined ? [] : place(parent)), row];
  };
  return rows
    .toSorted(
      inTimeOrder(
        (row) => row.created_at,
        (row) => row.id,
      ),
    )
    .flatMap((row) => place(row));
}

export const clinicalRecords: Unit = {
  name: "clinical records",
  steps: (move) => {
    const { source, reader, ids } = move;
    const revisions = Map.groupBy(
      source.rows("patient_clinical_revisions").toSorted((a, b) => a.version - b.version),
      (row) => row.record_id,
    );
    const lineages = parentsFirst(source.rows("patient_clinical_records")).map(({ id }) => {
      const [begun, ...later] = revisions.get(id) ?? [];
      return {
        formerId: id,
        first: (tx: Transaction) =>
          tx.create({
            ...toDocument(toRecord(begun, move)),
            identifier: [legacyId(id)],
            id: undefined,
          }),
        later: later.map((row) => (tx: Transaction, current: Stored<DocumentReference>) => {
          tx.update(current, toDocument(toRecord(row, move), current));
        }),
      };
    });
    return inGenerations<DocumentReference>("DocumentReference", lineages, {
      read: async (wanted) => reader.many("DocumentReference", wanted),
      ids,
      size: 45,
    });
  },
};

export const signers: Unit = {
  name: "signers",
  steps: ({ source, people }) =>
    inSteps(
      // A permission of somebody whose profile is gone lets nobody sign.
      source.rows("clinical_signers").flatMap((row) => {
        const userId = people.idOf(row.user_id);
        return userId === null ? [] : [{ ...row, userId }];
      }),
      100,
    ).map((rows): Step => (tx) => {
      for (const { userId, ...row } of rows) {
        const grant = toSignerGrant({
          userId,
          enabled: row.enabled,
          version: row.version,
          configuredBy: people.author(row.configured_by, null),
          configuredAt: row.configured_at,
        });
        tx.create({ ...grant, id: undefined });
      }
    }),
};
