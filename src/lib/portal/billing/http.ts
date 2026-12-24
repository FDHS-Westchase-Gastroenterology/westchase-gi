import { COMMON_FAILURE_STATUSES } from "@/lib/portal/infrastructure/failure-status";

import type { BillingFailureCode } from "./contracts";

const failureStatuses = {
  ...COMMON_FAILURE_STATUSES,
  appointment_patient_mismatch: 409,
  entry_not_found: 404,
  entry_reversed: 409,
  payment_has_refunds: 409,
  refund_exceeds_payment: 409,
  amount_out_of_range: 409,
} satisfies Record<BillingFailureCode, number>;

export function billingFailureStatus(code: BillingFailureCode): number {
  return failureStatuses[code];
}
