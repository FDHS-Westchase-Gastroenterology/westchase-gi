import "server-only";

import {
  findPeopleInputSchema,
  findPeopleOutcomeSchema,
  patientReadInputSchema,
  patientSearchInputSchema,
} from "@/domains/patients/contract";
import { checkedCall } from "@/platform/database/checked-call";

import { patientReadDatabaseSchema, patientSearchDatabaseSchema } from "./rows";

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
