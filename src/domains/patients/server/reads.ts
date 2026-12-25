import "server-only";

import { z } from "zod";

import {
  findPeopleInputSchema,
  findPeopleOutcomeSchema,
  patientFailureSchema,
  patientHistorySchema,
  patientLinkedRequestSchema,
  patientReadInputSchema,
  patientReadOutcomeSchema,
  patientRequestsSchema,
  patientRevisionSchema,
  patientSearchInputSchema,
  patientSearchOutcomeSchema,
  patientSummarySchema,
} from "@/domains/patients/contract";
import { storedRequestStateSchema } from "@/domains/requests/contract/workflow";
import { checkedCall } from "@/platform/database/checked-call";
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

const patientSearchDatabaseSchema = z.union([
  patientSearchOutcomeSchema.options[0].extend({ patients: z.array(patientRow) }),
  patientFailureSchema,
]);

const patientReadDatabaseSchema = z.union([
  patientReadOutcomeSchema.options[0].extend({
    patient: patientRow,
    history: patientHistorySchema.extend({ items: z.array(revisionRow) }),
    requests: patientRequestsSchema.extend({ items: z.array(linkedRequestRow) }),
  }),
  patientFailureSchema,
]);

export const searchPatients = checkedCall({
  name: "portal_search_patients",
  input: patientSearchInputSchema,
  args: (actor, { query, archived, limit, after }) => ({
    p_actor_id: actor.id,
    p_query: query,
    p_archived: archived,
    p_limit: limit,
    p_after_name: after?.name ?? null,
    p_after_id: after?.id ?? null,
  }),
  reply: patientSearchDatabaseSchema,
});

export const readPatient = checkedCall({
  name: "portal_read_patient",
  input: patientReadInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_patient_id: input.patientId,
    p_history_before: input.historyBefore,
    p_links_after: input.linksAfter,
  }),
  reply: patientReadDatabaseSchema,
});

/** The schedule's search: people whose name has a word starting with each word typed, or whose
    phone holds the digits typed. The function returns camel-cased JSON already. */
export const findPeople = checkedCall({
  name: "portal_find_people",
  input: findPeopleInputSchema,
  args: (actor, input) => ({ p_actor_id: actor.id, p_query: input.query, p_limit: input.limit }),
  reply: findPeopleOutcomeSchema,
});
