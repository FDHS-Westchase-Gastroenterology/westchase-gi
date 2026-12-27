// Appointment-request workflow vocabulary: states, commands, typed
// Rejections and history lines. Which command a state allows is not here:
// The server decides that (server/workflow-rules.ts).
//
// This module is pure and importable from client and server code alike.
//
// Staff-facing language rule (spec §2): the durable state is
// `booked`; every staff surface renders it as **Scheduled**, never
// "Booked". The words staff read live in format.ts beside this file;
// This module carries the vocabulary, its parsers, and the two
// Translations between durable state and staff-facing status.

import { z } from "zod";

/** Durable request states. `SCHEDULED` is not a state (spec §4.1). */
export const REQUEST_STATES = ["new", "contacted", "booked", "closed"] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

/** Stable request-worklist groups shared by the server and its consumers. */
export const ATTENTION_BUCKETS = [
  "new",
  "follow_up",
  "stale",
  "upcoming",
  "scheduled",
  "closed",
] as const;
export type AttentionBucket = (typeof ATTENTION_BUCKETS)[number];

function included<T extends string>(values: readonly T[], raw: string): T | null {
  for (const value of values) {
    if (value === raw) return value;
  }
  return null;
}

/**
 * Read-side normalization for retained legacy rows (spec §14):
 * this application understands the legacy stored value `scheduled` as
 * `booked` but never writes it.
 */
export function normalizeRequestState(raw: string): RequestState | null {
  if (raw === "scheduled") return "booked";
  return included(REQUEST_STATES, raw);
}

/**
 * A stored `status` column parsed into the durable state. Every row reader
 * decodes through this, so no reader spells the legacy alias itself.
 */
export const storedRequestStateSchema = z.string().transform((raw, ctx) => {
  const state = normalizeRequestState(raw);
  if (state === null) {
    ctx.addIssue({ code: "custom", message: `Unknown request state: ${raw}` });
    return z.NEVER;
  }
  return state;
});

// ---------------------------------------------------------------------------
// Staff-facing status (spec §2–§3). Staff views, URL filters, print
// Selections and the CSV export address requests by status, in which the
// Durable `booked` reads as `scheduled`. A status is never stored:
// `presentationStatus` is the one translation out of a state, and
// `STATUS_STATES` the one translation back into the states of a query.
// ---------------------------------------------------------------------------

export const REQUEST_STATUSES = ["new", "contacted", "scheduled", "closed"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export function parseRequestStatus(raw: string): RequestStatus | null {
  return included(REQUEST_STATUSES, raw);
}

export function presentationStatus(state: RequestState): RequestStatus {
  return state === "booked" ? "scheduled" : state;
}

/** The durable state each staff-facing status selects. */
export const STATUS_STATES = {
  new: "new",
  contacted: "contacted",
  scheduled: "booked",
  closed: "closed",
} as const satisfies Record<RequestStatus, RequestState>;

/** Contact-attempt outcomes (spec §5.1). */
export const CONTACT_OUTCOMES = ["reached_follow_up", "voicemail", "no_answer"] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];

export function parseContactOutcome(raw: string): ContactOutcome | null {
  return included(CONTACT_OUTCOMES, raw);
}

/** Contact facts without implying that another call is needed. */
export const CONTACT_COMPLETION_RESULTS = ["reached", "voicemail", "no_answer"] as const;
export type ContactCompletionResult = (typeof CONTACT_COMPLETION_RESULTS)[number];

export function parseContactCompletionResult(raw: string): ContactCompletionResult | null {
  return included(CONTACT_COMPLETION_RESULTS, raw);
}

/** The closure reason a completed contact sets. No other command may give it. */
export const CONTACT_COMPLETION_REASON = "no_further_contact";

/** Typed unbooked closure reasons (spec §5.3). */
export const CLOSURE_REASONS = [
  "not_actionable",
  "wont_schedule",
  CONTACT_COMPLETION_REASON,
] as const;
export type ClosureReason = (typeof CLOSURE_REASONS)[number];

export function parseClosureReason(raw: string): ClosureReason | null {
  return included(CLOSURE_REASONS, raw);
}

/** Semantic staff lifecycle commands (spec §5). */
export const WORKFLOW_COMMAND_KINDS = [
  "record_contact_attempt",
  "record_contact_and_close",
  "confirm_booking_handoff",
  "close_request",
  "reopen_request",
  "set_call_again",
  "undo_latest_transition",
  "classify_legacy_closure",
] as const;
export type WorkflowCommandKind = (typeof WORKFLOW_COMMAND_KINDS)[number];

export function parseWorkflowCommandKind(raw: string): WorkflowCommandKind | null {
  return included(WORKFLOW_COMMAND_KINDS, raw);
}

/**
 * Typed command rejections (spec §7.1). `unavailable` is the shell's
 * infrastructure failure, distinct from every domain rejection: nothing
 * is known to have been written, and nothing may be presented as saved.
 */
export const COMMAND_REJECTIONS = [
  "unauthorized",
  "not_found",
  "invalid_command",
  "illegal_transition",
  "stale_version",
  "idempotency_conflict",
  /* It may have been saved. Sending the same decision again with its key finds out. */
  "pending",
  "unavailable",
] as const;
export type CommandRejection = (typeof COMMAND_REJECTIONS)[number];

// ---------------------------------------------------------------------------
// Read-side contract: Request history (spec §6). The backend read module
// Composes it; the UI renders it. Actors are
// Staff emails — display-name resolution stays a UI concern.
// ---------------------------------------------------------------------------

/**
 * One Request history entry. History keeps notes, contact attempts,
 * transitions, delivery outcomes, and Undo evidence distinct.
 * Entries render newest-first; `at` is the durable occurrence time.
 */
export type HistoryEntry =
  | { kind: "created"; origin: "staff" | "website"; at: string }
  | {
      kind: "contact_completed";
      id: string;
      outcome: ContactCompletionResult;
      closureReason: typeof CONTACT_COMPLETION_REASON;
      from: RequestState;
      to: "closed";
      undone: boolean;
      actor: string;
      at: string;
    }
  | {
      kind: "contact_attempt";
      id: string;
      outcome: ContactOutcome;
      callAgainAt: string | null;
      actor: string;
      at: string;
    }
  | { kind: "note"; id: string; text: string; actor: string; at: string }
  | {
      kind: "transition";
      id: string;
      command: WorkflowCommandKind;
      from: RequestState;
      to: RequestState;
      closureReason: ClosureReason | null;
      /** Immutable call-again time selected by reopen or a legacy correction. */
      callAgainAt: string | null;
      /** Immutable appointment time recorded by a booking handoff. */
      appointmentAt: string | null;
      /** True when a later Undo compensated this transition. */
      undone: boolean;
      actor: string;
      at: string;
    }
  | {
      kind: "undo";
      id: string;
      restoredState: RequestState;
      actor: string;
      at: string;
    }
  | {
      kind: "legacy_classified";
      id: string;
      to: RequestState;
      actor: string;
      at: string;
    }
  | {
      kind: "delivery";
      id: string;
      recipient: string;
      /** `unconfirmed` when nobody can say whether the email went out. */
      outcome: "accepted" | "failed" | "unconfirmed";
      at: string;
    };
