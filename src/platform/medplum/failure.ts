import { getStatus, isOperationOutcome, OperationOutcomeError } from "@medplum/core";

import { PortalUnavailableError } from "@/platform/session/availability";
import { StoreUnavailable } from "@/platform/store/table";

/* What can go wrong between this server and Medplum, sorted by what the caller may conclude.
   Nothing here carries a response body, a diagnostic or an identifier: Medplum puts the values it
   refused in its messages. Log an error of this file, compare its `kind`, never show it. */

/**
 * - `unavailable`: no usable answer to a read, or a write that was refused before it ran.
 * - `precondition`: the server refused the whole write because a version it named has moved on.
 * - `refused`: the server refused the whole write for another reason: a policy or a bad resource.
 * - `ambiguous`: a write may or may not have been applied.
 * - `integrity`: the stored state contradicts itself, so nothing may be concluded from it.
 */
export type FailureKind = "ambiguous" | "integrity" | "precondition" | "refused" | "unavailable";

const MESSAGES: Readonly<Record<FailureKind, string>> = {
  ambiguous: "A clinical data write has no confirmed outcome",
  integrity: "Clinical data failed an integrity check",
  precondition: "A clinical data write lost its version check",
  refused: "The clinical data store refused a request",
  unavailable: "The clinical data store did not answer",
};

export class MedplumFailure extends Error {
  override readonly name = "MedplumFailure";
  readonly kind: FailureKind;
  /** The HTTP status, or null when there was no response. */
  readonly status: number | null;

  constructor(kind: FailureKind, status: number | null = null) {
    super(MESSAGES[kind]);
    this.kind = kind;
    this.status = status;
  }
}

/** A server that cannot be reached is not a server that said no. */
export class MedplumNotConfigured extends Error {
  override readonly name = "MedplumNotConfigured";
}

/** The status of a failure the SDK raised, or null when the server gave no answer. */
function statusOf(error: unknown): number | null {
  if (error instanceof OperationOutcomeError) return getStatus(error.outcome);
  if (isOperationOutcome(error)) return getStatus(error);
  return null;
}

/** Whether a read failed only because the record is not there, or not for this caller to see. */
export const isMissing = (error: unknown): boolean => {
  const status = statusOf(error);
  return status === 404 || status === 410;
};

/** Sorts a failed read. A refused read is `refused`; everything else gave no usable answer. */
export function readFailure(error: unknown): MedplumFailure {
  if (error instanceof MedplumFailure) {
    return error.kind === "ambiguous" ? new MedplumFailure("unavailable", error.status) : error;
  }
  const status = statusOf(error);
  return new MedplumFailure(status === 401 || status === 403 ? "refused" : "unavailable", status);
}

/**
 * Sorts a failed write. Only an answer the server gives before or instead of committing proves the
 * write had no effect; a lost connection, a timeout or a server error proves nothing.
 */
export function writeFailure(error: unknown): MedplumFailure {
  if (error instanceof MedplumFailure) return error;
  const status = statusOf(error);
  if (status === 409 || status === 412) return new MedplumFailure("precondition", status);
  if (status === 429) return new MedplumFailure("unavailable", status);
  if (status !== null && status >= 400 && status < 500 && status !== 408) {
    return new MedplumFailure("refused", status);
  }
  return new MedplumFailure("ambiguous", status);
}

/** Whether a failed read means "try again later" and not "this is a bug or an attack". */
export const isOutage = (error: unknown): boolean =>
  (error instanceof MedplumFailure && error.kind === "unavailable") ||
  error instanceof PortalUnavailableError ||
  error instanceof StoreUnavailable ||
  error instanceof MedplumNotConfigured;

/** The one line a failure may leave in a log: its kind, its status, and where it happened. */
export function logFailure(where: string, error: unknown): void {
  const detail =
    error instanceof MedplumFailure
      ? { kind: error.kind, status: error.status }
      : { kind: error instanceof Error ? error.name : "unknown" };
  console.error(`[medplum] ${where}`, detail);
}
