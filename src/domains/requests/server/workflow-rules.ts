import type {
  ClosureReason,
  ContactCompletionResult,
  ContactOutcome,
  RequestState,
  WorkflowCommandKind,
} from "@/domains/requests/contract/workflow";
import { CONTACT_COMPLETION_REASON } from "@/domains/requests/contract/workflow";

/* What a decision does to a request, and which decisions a request takes. Every way a request can
   change goes through `workAfter`: the card, a visit booked, moved or cancelled for it, and Undo. */

/** Where a request stands. Each state holds exactly the fields that belong to it. */
export interface RequestWork {
  readonly state: RequestState;
  readonly callAgainAt: string | null;
  readonly bookingConfirmedAt: string | null;
  /** When the appointment is. Null while booked means the time is unknown, never "no visit". */
  readonly appointmentAt: string | null;
  readonly closedAt: string | null;
  readonly closureReason: ClosureReason | null;
  /** What the portal before this one called the closure, kept as it was. */
  readonly closureDisposition: string | null;
  readonly closureProvenance: string | null;
  /** A closure from before reasons existed, which staff still have to classify. */
  readonly legacyReviewRequired: boolean;
}

export const NEW_WORK: RequestWork = {
  state: "new",
  callAgainAt: null,
  bookingConfirmedAt: null,
  appointmentAt: null,
  closedAt: null,
  closureReason: null,
  closureDisposition: null,
  closureProvenance: null,
  legacyReviewRequired: false,
};

type StaffClosure = Exclude<ClosureReason, typeof CONTACT_COMPLETION_REASON>;

export type RequestChange =
  | {
      readonly command: "record_contact_attempt";
      readonly outcome: ContactOutcome;
      /** Null when the chosen day can no longer be chosen. */
      readonly callAgainAt: string | null;
    }
  | { readonly command: "record_contact_and_close"; readonly outcome: ContactCompletionResult }
  | { readonly command: "confirm_booking_handoff"; readonly appointmentAt: string }
  | { readonly command: "close_request"; readonly reason: StaffClosure }
  | { readonly command: "reopen_request"; readonly callAgainAt: string | null }
  | { readonly command: "set_call_again"; readonly callAgainAt: string | null }
  | { readonly command: "classify_legacy_closure"; readonly as: StaffClosure | "booked" }
  | { readonly command: "undo_latest_transition"; readonly decisionId: string };

/** One decision a request has taken, in the order they were taken. */
export interface RequestDecision {
  readonly id: string;
  readonly command: WorkflowCommandKind;
  readonly from: RequestState;
  readonly to: RequestState;
  readonly reason: string | null;
  readonly callAgainAt: string | null;
  readonly appointmentAt: string | null;
  /** The decision this one undid. */
  readonly undoes: string | null;
  readonly provenance: "legacy_review" | "migration" | "staff";
  /** The request's version once it was taken. */
  readonly version: number;
  /** Where the request stood before, which is what Undo puts back. */
  readonly prior: RequestWork;
  readonly at: string;
}

const UNDO_WINDOW_MS = 15 * 60_000;

/** Whether the fields a request holds are the ones its state calls for. */
export function isWhole(work: RequestWork): boolean {
  const { callAgainAt, bookingConfirmedAt, closedAt, closureReason, legacyReviewRequired } = work;
  const openFields = callAgainAt === null && bookingConfirmedAt === null;
  const closureFields = closedAt === null && closureReason === null && !legacyReviewRequired;
  switch (work.state) {
    case "new":
      return openFields && closureFields && work.appointmentAt === null;
    case "contacted":
      return bookingConfirmedAt === null && closureFields && work.appointmentAt === null;
    case "booked":
      return callAgainAt === null && bookingConfirmedAt !== null && closureFields;
    case "closed":
    default: {
      if (!openFields || work.appointmentAt !== null) return false;
      if (legacyReviewRequired) return closedAt === null && closureReason === null;
      const explained =
        closureReason !== null || work.closureProvenance === "migration_unconverted";
      return closedAt !== null && explained;
    }
  }
}

type Refusal = "invalid_command" | "undo_unavailable";
export type Applied =
  | { readonly refuse: Refusal }
  | { readonly work: RequestWork; readonly reason: string | null };

const refuse = (code: Refusal): Applied => ({ refuse: code });
const isOpen = (state: RequestState) => state === "new" || state === "contacted";

/** What staff may give as the reason for closing a request that stands here. */
const CLOSURES: Readonly<Record<RequestState, readonly StaffClosure[]>> = {
  new: ["not_actionable"],
  contacted: ["not_actionable", "wont_schedule"],
  booked: ["wont_schedule"],
  closed: [],
};

export interface Standing {
  readonly work: RequestWork;
  readonly version: number;
  readonly decisions: readonly RequestDecision[];
}

function undone({ version, decisions }: Standing, decisionId: string, at: string): Applied {
  const latest = decisions.at(-1);
  const available =
    latest?.id === decisionId &&
    // Something other than a decision has changed the request since: a visit was moved.
    latest.version === version &&
    latest.command !== "undo_latest_transition" &&
    latest.command !== "classify_legacy_closure" &&
    Date.parse(at) - Date.parse(latest.at) <= UNDO_WINDOW_MS &&
    isWhole(latest.prior);
  return available ? { work: latest.prior, reason: null } : refuse("undo_unavailable");
}

/** Where a request stands after a change, or why it does not take it. */
export function workAfter(standing: Standing, change: RequestChange, at: string): Applied {
  const { state, callAgainAt, legacyReviewRequired } = standing.work;
  const contacted = (day: string): RequestWork => ({
    ...NEW_WORK,
    state: "contacted",
    callAgainAt: day,
  });
  const closed = (closureReason: ClosureReason): RequestWork => ({
    ...NEW_WORK,
    state: "closed",
    closedAt: at,
    closureReason,
  });
  switch (change.command) {
    case "record_contact_attempt":
      return isOpen(state) && change.callAgainAt !== null
        ? { work: contacted(change.callAgainAt), reason: change.outcome }
        : refuse("invalid_command");
    case "record_contact_and_close":
      return isOpen(state)
        ? { work: closed(CONTACT_COMPLETION_REASON), reason: change.outcome }
        : refuse("invalid_command");
    case "confirm_booking_handoff":
      return isOpen(state)
        ? {
            work: {
              ...NEW_WORK,
              state: "booked",
              bookingConfirmedAt: at,
              appointmentAt: change.appointmentAt,
            },
            reason: null,
          }
        : refuse("invalid_command");
    case "close_request":
      return CLOSURES[state].includes(change.reason)
        ? { work: closed(change.reason), reason: change.reason }
        : refuse("invalid_command");
    case "reopen_request":
      return !isOpen(state) && !legacyReviewRequired && change.callAgainAt !== null
        ? { work: contacted(change.callAgainAt), reason: null }
        : refuse("invalid_command");
    case "set_call_again":
      return state === "contacted" && callAgainAt === null && change.callAgainAt !== null
        ? { work: contacted(change.callAgainAt), reason: null }
        : refuse("invalid_command");
    case "classify_legacy_closure":
      if (!legacyReviewRequired) return refuse("invalid_command");
      return change.as === "booked"
        ? { work: { ...NEW_WORK, state: "booked", bookingConfirmedAt: at }, reason: "booked" }
        : { work: closed(change.as), reason: change.as };
    case "undo_latest_transition":
    default:
      return undone(standing, change.decisionId, at);
  }
}
