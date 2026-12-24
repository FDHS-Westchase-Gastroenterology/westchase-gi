import { createPortalCommandRoute } from "@/lib/portal/infrastructure/command-route";
import { schedulingInputSchema } from "@/lib/portal/scheduling/contracts";
import { schedulingFailureStatus } from "@/lib/portal/scheduling/http";
import { executeSchedulingOperation } from "@/lib/portal/scheduling/service";

// Calendar filters and patient identifiers stay inside the private request body.
export const POST = createPortalCommandRoute({
  role: "staff",
  schema: schedulingInputSchema,
  execute: executeSchedulingOperation,
  statusForCode: schedulingFailureStatus,
  maxBytes: 65_536,
  invalidCode: "invalid_command",
});
