import "server-only";

import { z } from "zod";

import {
  patientFailureSchema,
  patientHistorySchema,
  patientLinkedRequestSchema,
  patientReadOutcomeSchema,
  patientRequestsSchema,
  patientRevisionSchema,
  patientSearchOutcomeSchema,
  patientSummarySchema,
} from "@/domains/patients/contract";
import { storedRequestStateSchema } from "@/domains/requests/contract/workflow";
import { fromRow } from "@/platform/database/from-row";

const patientRow = fromRow(patientSummarySchema);

const revisionRow = fromRow(
  patientRevisionSchema.extend({ before: patientRow.nullable(), after: patientRow }),
  (row) => ({
    before: row.before_record,
    after: row.after_record,
    actor: { id: row.actor_id, email: row.actor_email },
  }),
);

const linkedRequestRow = fromRow(
  patientLinkedRequestSchema.extend({ state: storedRequestStateSchema }),
  (row) => ({ receivedAt: row.request_created_at, state: row.request_status }),
);

export const patientSearchDatabaseSchema = z.union([
  patientSearchOutcomeSchema.options[0].extend({ patients: z.array(patientRow) }),
  patientFailureSchema,
]);

export const patientReadDatabaseSchema = z.union([
  patientReadOutcomeSchema.options[0].extend({
    patient: patientRow,
    history: patientHistorySchema.extend({ items: z.array(revisionRow) }),
    requests: patientRequestsSchema.extend({ items: z.array(linkedRequestRow) }),
  }),
  patientFailureSchema,
]);
