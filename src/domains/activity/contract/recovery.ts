/* What an administrator has to know about when something did not end the way it should. The job
   that looks for these (workers/routine) says what it found and never repairs it. */

/** Found by the job, and recorded as cases. */
export const CASE_KINDS = [
  /** A change was sent and cut off. It is proven that nothing was saved. */
  "command_unsaved",
  /** One retry key was recorded for two changes. */
  "duplicate_receipt",
  /** A saved change without the record of who made it. */
  "missing_evidence",
  /** Two visits hold the same provider's or the same patient's time. */
  "visits_overlap",
  /** A visit does not hold its time on the calendar, or time is held by no visit. */
  "visit_time_unheld",
  /** A request and the visit booked from it say different things. */
  "request_link_broken",
  /** A record that does not read, which every screen therefore leaves alone. */
  "record_unreadable",
] as const;
export type CaseKind = (typeof CASE_KINDS)[number];

/* Kinds nothing can undo or prove right later. The job cannot see that they are dealt with, so an
   administrator says so. The others close when the job finds the records whole again. */
const REVIEWED: ReadonlySet<CaseKind> = new Set([
  "command_unsaved",
  "duplicate_receipt",
  "missing_evidence",
]);
export const isReviewed = (kind: CaseKind): boolean => REVIEWED.has(kind);

/** Read from the changes themselves, which stay open until the other side has answered. */
export type RecoveryKind = CaseKind | "account_change_open" | "website_change_open";

/** Where an administrator can look at a record a case is about. */
export interface RecoveryLink {
  readonly to: "request" | "patient" | "day" | "staff" | "software";
  /** The record, or the day; null for a settings screen. */
  readonly id: string | null;
}

export interface RecoveryEntry {
  readonly id: string;
  readonly kind: RecoveryKind;
  readonly foundAt: string;
  /** The random code an alert about it carried, to tell them apart by phone. */
  readonly reference: string | null;
  /** Whose change it was, or whom it is about, when that is known. */
  readonly who: string | null;
  /** The kind of change that was cut off, such as `appointments`. */
  readonly family: string | null;
  readonly links: readonly RecoveryLink[];
  /** Whether this administrator can close it. */
  readonly closes: "by_itself" | "by_review";
  readonly closed: {
    readonly at: string;
    /** Null when the job found the records whole again. */
    readonly by: string | null;
  } | null;
}

export type RecoveryList =
  | { readonly ok: true; readonly entries: readonly RecoveryEntry[] }
  | { readonly ok: false; readonly code: "unavailable" };

export type ReviewResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "forbidden" | "not_found" | "pending" | "unavailable" };
