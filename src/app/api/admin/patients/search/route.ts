import { createPortalCommandRoute } from "@/lib/portal/infrastructure/command-route";
import { patientSearchInputSchema } from "@/lib/portal/patients/contracts";
import { patientFailureStatus } from "@/lib/portal/patients/http";
import { searchPatients } from "@/lib/portal/patients/reads";

// Search terms and name cursors belong in the private body, never in URLs.
export const POST = createPortalCommandRoute({
  role: "staff",
  schema: patientSearchInputSchema,
  execute: searchPatients,
  statusForCode: patientFailureStatus,
  invalidCode: "invalid_command",
});
