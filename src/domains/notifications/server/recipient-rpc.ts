import "server-only";

/* What the recipient functions' refusals mean to staff. */

/**
 * PGRST202 is PostgREST's stable schema-cache signal for a function signature
 * it cannot find. No other failure may reopen the non-atomic compatibility
 * path: permissions, validation, and infrastructure errors must fail closed.
 */
export function isRecipientRpcMissing(sqlstate: string): boolean {
  return sqlstate === "PGRST202";
}

export function addFailureCode(sqlstate: string): "conflict" | "unavailable" {
  return sqlstate === "23505" ? "conflict" : "unavailable";
}

export function changeFailureCode(sqlstate: string): "not_found" | "unavailable" {
  return sqlstate === "P0002" || sqlstate === "22P02" ? "not_found" : "unavailable";
}
