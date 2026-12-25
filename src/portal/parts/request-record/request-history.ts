import {
  CLOSURE_REASON_LABELS,
  CONTACT_COMPLETION_LABELS,
  followUpWhenLabel,
  stateLabel,
} from "@/domains/requests/contract/format";
import type { HistoryEntry } from "@/domains/requests/contract/workflow";

// Request history keeps each evidence kind distinct (spec §6): contact
// Attempts, lifecycle transitions, Undo evidence, the legacy-review
// Classification, and relevant delivery outcomes. Notes keep their own
// Staff surface above the panel; the technical audit stays on the
// Activity log page. A RecordContactAttempt save renders once — as its
// Contact attempt — so its self-transition row is presentation-skipped.

/** The portal icon a row carries; `dot` is the system's quiet mark. */
export type HistoryIcon =
  | "no-answer"
  | "voicemail"
  | "reached"
  | "note"
  | "closed"
  | "booked"
  | "undo"
  | "reopened"
  | "alert"
  | "dot";

/** How one entry reads in the history. */
interface HistoryEvent {
  readonly icon: HistoryIcon;
  readonly text: string;
}

/** The entries worded here; the sheet and the printed page each word a
    call attempt and a note their own way. */
type WordedEntry = Exclude<HistoryEntry, { kind: "contact_attempt" | "note" }>;

/* The receipt, a legacy classification, and any other move of state are
   the system's own marks, so they carry the dot. */
export function historyEvent(entry: Readonly<WordedEntry>): HistoryEvent | null {
  switch (entry.kind) {
    case "created":
      return {
        icon: "dot",
        text:
          entry.origin === "staff"
            ? "Appointment request added by staff"
            : "Appointment request received from the website",
      };
    case "contact_completed":
      return {
        icon: "closed",
        text: `${CONTACT_COMPLETION_LABELS[entry.outcome]} — request closed; no further contact needed`,
      };
    case "transition":
      return transitionEvent(entry);
    case "undo":
      return { icon: "undo", text: `Undo — restored to ${stateLabel(entry.restoredState)}` };
    case "legacy_classified":
      return {
        icon: "dot",
        text:
          entry.to === "booked"
            ? "Record reviewed — an appointment was booked (Scheduled)"
            : "Record reviewed — closed without an appointment",
      };
    case "delivery": {
      const recipient = entry.recipient !== "" ? entry.recipient : "recipient unavailable";
      return entry.accepted
        ? { icon: "dot", text: `Notification email accepted for delivery — ${recipient}` }
        : { icon: "alert", text: `Notification email failed — ${recipient}` };
    }
  }
  return null;
}

function transitionEvent(
  entry: Readonly<Extract<HistoryEntry, { kind: "transition" }>>,
): HistoryEvent | null {
  const callAgain =
    entry.callAgainAt !== null && entry.callAgainAt !== ""
      ? followUpWhenLabel(entry.callAgainAt)
      : null;
  switch (entry.command) {
    case "record_contact_attempt":
      return null;
    case "confirm_booking_handoff":
      return { icon: "booked", text: "Marked Scheduled — appointment booked" };
    case "close_request":
      return {
        icon: "closed",
        text: `Closed — ${entry.closureReason !== null ? CLOSURE_REASON_LABELS[entry.closureReason] : "no appointment booked"}`,
      };
    case "reopen_request":
      return {
        icon: "reopened",
        text: `Reopened — returned to Contacted — ${callAgain !== null ? `call again ${callAgain}` : "no call-again day was set"}`,
      };
    case "set_call_again":
      return {
        icon: "dot",
        text:
          callAgain !== null
            ? `Call-again day set — ${callAgain}`
            : "Call-again day correction recorded",
      };
    case "record_contact_and_close":
    case "undo_latest_transition":
    case "classify_legacy_closure":
      break;
  }
  return { icon: "dot", text: `Marked ${stateLabel(entry.to)}` };
}
