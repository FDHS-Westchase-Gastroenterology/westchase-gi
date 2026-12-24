import { clinicalInputSchema } from "@/lib/portal/clinical/contracts";
import { clinicalFailureStatus } from "@/lib/portal/clinical/http";
import { executeClinicalOperation } from "@/lib/portal/clinical/service";
import { createPortalCommandRoute } from "@/lib/portal/infrastructure/command-route";

export const POST = createPortalCommandRoute({
  role: "staff",
  schema: clinicalInputSchema,
  execute: executeClinicalOperation,
  statusForCode: clinicalFailureStatus,
  maxBytes: 96 * 1024,
  invalidCode: "invalid_command",
});
