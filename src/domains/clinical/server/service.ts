import "server-only";

import {
  clinicalCommandInputSchema,
  clinicalCommandOutcomeSchema,
  clinicalListInputSchema,
  clinicalReadInputSchema,
  clinicalSignersInputSchema,
} from "@/domains/clinical/contract";
import type {
  ClinicalCommandInput,
  ClinicalCommandOutcome,
  ClinicalListInput,
  ClinicalListOutcome,
  ClinicalReadInput,
  ClinicalReadOutcome,
  ClinicalSignersInput,
  ClinicalSignersOutcome,
} from "@/domains/clinical/contract";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import { signCommand } from "@/platform/database/command-signature";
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
  const { idempotencyKey, command } = parsed.data;
  const fingerprint = signCommand({ label: "clinical-command" }, { actorId: actor.id, command });
  if (fingerprint === null) return { ok: false, code: "unavailable" };
  return call(
    "portal_execute_clinical_command",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    clinicalCommandOutcomeSchema,
    db,
  );
}

/** A patient's clinical records, newest first, without their contents. */
export async function listClinicalRecords(
  actor: Actor,
  input: Readonly<ClinicalListInput>,
  db?: CallConnection,
): Promise<ClinicalListOutcome> {
  const parsed = clinicalListInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { patientId, query, status, kind, limit, after } = parsed.data;
  return call(
    "portal_list_patient_clinical_records",
    {
      p_actor_id: actor.id,
      p_patient_id: patientId,
      p_query: query,
      p_status: status,
      p_record_kind: kind,
      p_limit: limit,
      p_after_created_at: after?.createdAt ?? null,
      p_after_id: after?.id ?? null,
    },
    clinicalListDatabaseSchema,
    db,
  );
}

/** One clinical record, with the revisions behind it. */
export async function readClinicalRecord(
  actor: Actor,
  input: Readonly<ClinicalReadInput>,
  db?: CallConnection,
): Promise<ClinicalReadOutcome> {
  const parsed = clinicalReadInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return call(
    "portal_read_clinical_record",
    {
      p_actor_id: actor.id,
      p_record_id: parsed.data.recordId,
      p_before_version: parsed.data.beforeVersion,
    },
    clinicalReadDatabaseSchema,
    db,
  );
}

/** The staff who may sign clinical records, and those who could be allowed to. */
export async function listClinicalSigners(
  actor: Actor,
  input: Readonly<ClinicalSignersInput>,
  db?: CallConnection,
): Promise<ClinicalSignersOutcome> {
  const parsed = clinicalSignersInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return call(
    "portal_list_clinical_signers",
    {
      p_actor_id: actor.id,
      p_after_user_id: parsed.data.afterUserId,
      p_limit: parsed.data.limit,
    },
    clinicalSignersDatabaseSchema,
    db,
  );
}
