import { createPortalCommandRoute } from "@/lib/portal/infrastructure/command-route";
import { requestWorklistInputSchema } from "@/lib/portal/requests/worklist/contracts";
import { worklistFailureStatus } from "@/lib/portal/requests/worklist/http";
import { readRequestWorklist } from "@/lib/portal/requests/worklist/service";

export const POST = createPortalCommandRoute({
  role: "staff",
  schema: requestWorklistInputSchema,
  execute: readRequestWorklist,
  statusForCode: worklistFailureStatus,
  invalidCode: "invalid_query",
});
