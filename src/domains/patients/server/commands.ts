import "server-only";

import {
  patientCommandInputSchema,
  patientCommandOutcomeSchema,
} from "@/domains/patients/contract";
import { checkedCommand } from "@/platform/database/command";

export const executePatientCommand = checkedCommand({
  name: "portal_execute_patient_command",
  label: "patient-command",
  input: patientCommandInputSchema,
  reply: patientCommandOutcomeSchema,
});
