import "server-only";

import {
  patientCommandInputSchema,
  patientCommandOutcomeSchema,
} from "@/domains/patients/contract";
import type { PatientCommandInput, PatientCommandOutcome } from "@/domains/patients/contract";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import { signCommand } from "@/platform/database/command-signature";
import type { Actor } from "@/platform/session/auth";

export async function executePatientCommand(
  actor: Actor,
  input: Readonly<PatientCommandInput>,
  db?: CallConnection,
): Promise<PatientCommandOutcome> {
  const parsed = patientCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  // Identifying fields stay inside a keyed digest, never in receipt or audit metadata.
  const fingerprint = signCommand({ label: "patient-command" }, { actorId: actor.id, command });
  if (fingerprint === null) return { ok: false, code: "unavailable" };
  return call(
    "portal_execute_patient_command",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    patientCommandOutcomeSchema,
    db,
  );
}
