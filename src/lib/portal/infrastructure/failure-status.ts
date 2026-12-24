/* The HTTP statuses of the failures more than one portal service reports. A feature's `http.ts`
   spreads these and adds its own codes under `satisfies Record<FailureCode, number>`, so a new
   code without a status is a type error. */
export const COMMON_FAILURE_STATUSES = {
  invalid_command: 400,
  invalid_query: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  patient_not_found: 404,
  stale_version: 409,
  idempotency_conflict: 409,
  unavailable: 503,
} as const;

export type CommonFailureCode = keyof typeof COMMON_FAILURE_STATUSES;
