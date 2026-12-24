import { createPortalCommandRoute } from "@/lib/portal/infrastructure/command-route";
import { executePatientCommand } from "@/lib/portal/patients/commands";
import { patientCommandInputSchema } from "@/lib/portal/patients/contracts";
import { patientFailureStatus } from "@/lib/portal/patients/http";

export const POST = createPortalCommandRoute({
  role: "staff",
  schema: patientCommandInputSchema,
  execute: executePatientCommand,
  statusForCode: patientFailureStatus,
  invalidCode: "invalid_command",
});
