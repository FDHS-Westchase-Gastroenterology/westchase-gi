import { billingInputSchema } from "@/lib/portal/billing/contracts";
import { billingFailureStatus } from "@/lib/portal/billing/http";
import { executeBillingOperation } from "@/lib/portal/billing/service";
import { createPortalCommandRoute } from "@/lib/portal/infrastructure/command-route";

export const POST = createPortalCommandRoute({
  role: "staff",
  schema: billingInputSchema,
  execute: executeBillingOperation,
  statusForCode: billingFailureStatus,
  invalidCode: "invalid_command",
});
