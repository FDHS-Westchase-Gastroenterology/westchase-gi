import "server-only";

import {
  findPeopleInputSchema,
  findPeopleOutcomeSchema,
  patientReadInputSchema,
  patientSearchInputSchema,
} from "@/domains/patients/contract";
import type {
  FindPeopleInput,
  FindPeopleOutcome,
  PatientReadInput,
  PatientReadOutcome,
  PatientSearchInput,
  PatientSearchOutcome,
} from "@/domains/patients/contract";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import type { Actor } from "@/platform/session/auth";

import { patientReadDatabaseSchema, patientSearchDatabaseSchema } from "./rows";

export async function searchPatients(
  actor: Actor,
  input: Readonly<PatientSearchInput>,
  db?: CallConnection,
): Promise<PatientSearchOutcome> {
  const parsed = patientSearchInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { query, archived, limit, after } = parsed.data;
  return call(
    "portal_search_patients",
    {
      p_actor_id: actor.id,
      p_query: query,
      p_archived: archived,
      p_limit: limit,
      p_after_name: after?.name ?? null,
      p_after_id: after?.id ?? null,
    },
    patientSearchDatabaseSchema,
    db,
  );
}

export async function readPatient(
  actor: Actor,
  input: Readonly<PatientReadInput>,
  db?: CallConnection,
): Promise<PatientReadOutcome> {
  const parsed = patientReadInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return call(
    "portal_read_patient",
    {
      p_actor_id: actor.id,
      p_patient_id: parsed.data.patientId,
      p_history_before: parsed.data.historyBefore,
      p_links_after: parsed.data.linksAfter,
    },
    patientReadDatabaseSchema,
    db,
  );
}

/** The schedule's search: people whose name has a word starting with each word typed, or whose
    phone holds the digits typed. The function returns camel-cased JSON already. */
export async function findPeople(
  actor: Actor,
  input: Readonly<FindPeopleInput>,
  db?: CallConnection,
): Promise<FindPeopleOutcome> {
  const parsed = findPeopleInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return call(
    "portal_find_people",
    { p_actor_id: actor.id, p_query: parsed.data.query, p_limit: parsed.data.limit },
    findPeopleOutcomeSchema,
    db,
  );
}
