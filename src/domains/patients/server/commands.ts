import "server-only";

import {
  patientCommandInputSchema,
  patientCommandOutcomeSchema,
} from "@/domains/patients/contract";
import type { PatientCommandInput, PatientCommandOutcome } from "@/domains/patients/contract";
import type { CallConnection } from "@/platform/database/call";
import { callCommand } from "@/platform/database/command";
import type { Actor } from "@/platform/session/auth";

export async function executePatientCommand(
  actor: Actor,
  input: Readonly<PatientCommandInput>,
  db?: CallConnection,
): Promise<PatientCommandOutcome> {
  const parsed = patientCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  return callCommand(
    "portal_execute_patient_command",
    actor,
    { label: "patient-command", ...parsed.data },
    patientCommandOutcomeSchema,
    db,
  );
}
