import { COMMON_FAILURE_STATUSES } from "@/lib/portal/infrastructure/failure-status";

import type { PatientFailureCode } from "./contracts";

const failureStatuses = {
  ...COMMON_FAILURE_STATUSES,
  request_not_found: 404,
  patient_archived: 409,
  request_link_conflict: 409,
  unchanged: 409,
} satisfies Record<PatientFailureCode, number>;

export function patientFailureStatus(code: PatientFailureCode): number {
  return failureStatuses[code];
}
