import "server-only";

import { z } from "zod";

import {
  clinicalFailureSchema,
  clinicalHistorySchema,
  clinicalListOutcomeSchema,
  clinicalReadOutcomeSchema,
  clinicalRecordSchema,
  clinicalRevisionSchema,
  clinicalSignerSchema,
  clinicalSignersOutcomeSchema,
  clinicalSummarySchema,
} from "@/domains/clinical/contract";
import { fromRow } from "@/platform/database/from-row";

const summaryFields: Parameters<typeof fromRow>[1] = (row) => ({
  kind: row.record_kind,
  author: { id: row.author_id, email: row.author_email },
  signature:
    row.signed_at === null
      ? null
      : { id: row.signed_by, email: row.signed_by_email, at: row.signed_at },
});
/* An unsigned record leaves these out of its contract, and a note its document. */
const signerColumns = z.looseObject({
  signed_by: z.uuid().nullable(),
  signed_by_email: z.string().nullable(),
});
const documentColumns = signerColumns.extend({
  document_source: z.string().nullable(),
  document_reference: z.string().nullable(),
  document_sha256: z.string().nullable(),
});
const summaryRow = fromRow(clinicalSummarySchema, summaryFields, signerColumns);
const recordRow = fromRow(
  clinicalRecordSchema,
  (row) => ({
    ...summaryFields(row),
    document:
      row.record_kind === "note"
        ? null
        : {
            source: row.document_source,
            reference: row.document_reference,
            sha256: row.document_sha256,
          },
  }),
  documentColumns,
);
const revisionRow = fromRow(
  clinicalRevisionSchema.extend({ before: recordRow.nullable(), after: recordRow }),
  (row) => ({
    before: row.before_record,
    after: row.after_record,
    actor: { id: row.actor_id, email: row.actor_email },
  }),
);

export const clinicalListDatabaseSchema = z.union([
  clinicalListOutcomeSchema.options[0].extend({ records: z.array(summaryRow) }),
  clinicalFailureSchema,
]);
export const clinicalReadDatabaseSchema = z.union([
  clinicalReadOutcomeSchema.options[0].extend({
    record: recordRow,
    history: clinicalHistorySchema.extend({ items: z.array(revisionRow) }),
  }),
  clinicalFailureSchema,
]);
export const clinicalSignersDatabaseSchema = z.union([
  clinicalSignersOutcomeSchema.options[0].extend({
    signers: z.array(fromRow(clinicalSignerSchema)),
  }),
  clinicalFailureSchema,
]);
