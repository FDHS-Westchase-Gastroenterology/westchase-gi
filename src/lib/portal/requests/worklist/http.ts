import { COMMON_FAILURE_STATUSES } from "@/lib/portal/infrastructure/failure-status";

import type { RequestWorklistOutcome } from "./contracts";

type WorklistFailureCode = Extract<RequestWorklistOutcome, { ok: false }>["code"];

export function worklistFailureStatus(code: WorklistFailureCode): number {
  return COMMON_FAILURE_STATUSES[code];
}
