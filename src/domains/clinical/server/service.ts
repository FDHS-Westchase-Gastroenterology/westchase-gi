import "server-only";

import {
  clinicalCommandInputSchema,
  clinicalCommandOutcomeSchema,
  clinicalListInputSchema,
  clinicalReadInputSchema,
  clinicalSignersInputSchema,
} from "@/domains/clinical/contract";
import type { ClinicalCommandInput, ClinicalCommandOutcome } from "@/domains/clinical/contract";
import type { CallConnection } from "@/platform/database/call";
import { checkedCall } from "@/platform/database/checked-call";
import { callCommand } from "@/platform/database/command";
import type { Actor } from "@/platform/session/auth";

import {
  clinicalListDatabaseSchema,
  clinicalReadDatabaseSchema,
  clinicalSignersDatabaseSchema,
} from "./rows";

/** Creates, edits, signs or amends a clinical record, or says who may sign. */
export async function executeClinicalCommand(
  actor: Actor,
  input: Readonly<ClinicalCommandInput>,
  db?: CallConnection,
): Promise<ClinicalCommandOutcome> {
  const parsed = clinicalCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return callCommand(
    "portal_execute_clinical_command",
    actor,
    { label: "clinical-command", ...parsed.data },
    clinicalCommandOutcomeSchema,
    db,
  );
}

/** A patient's clinical records, newest first, without their contents. */
export const listClinicalRecords = checkedCall({
  name: "portal_list_patient_clinical_records",
  input: clinicalListInputSchema,
  args: (actor, { patientId, query, status, kind, limit, after }) => ({
    p_actor_id: actor.id,
    p_patient_id: patientId,
    p_query: query,
    p_status: status,
    p_record_kind: kind,
    p_limit: limit,
    p_after_created_at: after?.createdAt ?? null,
    p_after_id: after?.id ?? null,
  }),
  reply: clinicalListDatabaseSchema,
});

/** One clinical record, with the revisions behind it. */
export const readClinicalRecord = checkedCall({
  name: "portal_read_clinical_record",
  input: clinicalReadInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_record_id: input.recordId,
    p_before_version: input.beforeVersion,
  }),
  reply: clinicalReadDatabaseSchema,
});

/** The staff who may sign clinical records, and those who could be allowed to. */
export const listClinicalSigners = checkedCall({
  name: "portal_list_clinical_signers",
  input: clinicalSignersInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_after_user_id: input.afterUserId,
    p_limit: input.limit,
  }),
  reply: clinicalSignersDatabaseSchema,
});
