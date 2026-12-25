import type { RequestCommand } from "@/domains/requests/contract/command";
import { followUpShortLabel } from "@/domains/requests/contract/format";
import type { CommandRejection, RequestStatus } from "@/domains/requests/contract/workflow";
import { readoutDay } from "@/platform/time/readout-day";
import { addDays } from "@/platform/time/week-calendar";

/* The card records nothing until Save. Contact answers offer an explicit
   callback or No call, which records the contact result and closes the request.
   A booking is the booking calendar's to make (parts/booking/), not a Save.
   The calendar starts blank and preserves days staff picked while switching
   choices. Days are practice-local YYYY-MM-DD. */

export const CARD_ANSWERS = ["no_answer", "contacted", "booked", "not_actionable"] as const;
export type CardAnswer = (typeof CARD_ANSWERS)[number];

/** The answers in the queue's words, and nothing more: the calendar and
   the follow-up row say the rest. */
export const ANSWER_LABELS = {
  no_answer: "No answer",
  contacted: "Contacted",
  booked: "Appointment scheduled",
  not_actionable: "Close request",
} as const satisfies Record<CardAnswer, string>;

/** The second question a contact answer asks: whether the practice calls
   back. Two words each, on the calendar's lower edge. */
export const FOLLOW_UPS = ["call", "none"] as const;
export type FollowUp = (typeof FOLLOW_UPS)[number];

export const FOLLOW_UP_LABELS = {
  call: "Call again",
  none: "No call",
} as const satisfies Record<FollowUp, string>;

/** An answer about a call, which asks whether to call back. */
export function isContact(answer: CardAnswer | null): answer is "no_answer" | "contacted" {
  return answer === "no_answer" || answer === "contacted";
}

/** The sentence a request with nothing left to record shows instead of the question. The
   database refuses a decision on one either way; what the card shows is never the check. */
export function cardNoteFor(status: RequestStatus): string | null {
  if (status === "scheduled") return "Scheduled. Nothing is left to record.";
  if (status === "closed") return "Closed. Nothing is left to record.";
  return null;
}

/* ---- The draft ---- */

export interface CardDraft {
  readonly answer: CardAnswer | null;
  readonly followUp: FollowUp;
  /** The day staff clicked, or "" while the calendar is still blank. */
  readonly day: string;
}

export const INITIAL_DRAFT: CardDraft = { answer: null, followUp: "call", day: "" };

export type CardEvent =
  | { readonly type: "answer"; readonly answer: CardAnswer; readonly today: string }
  | { readonly type: "followUp"; readonly followUp: FollowUp }
  | { readonly type: "day"; readonly day: string };

/** Whether the calendar is live: only while the practice means to call again. */
export function needsDay(draft: Readonly<CardDraft>): boolean {
  return isContact(draft.answer) && draft.followUp === "call";
}

/** How far out the calendar reaches: a call-again 90 days, anything else 400. */
export function dayHorizon(answer: CardAnswer | null): number {
  return isContact(answer) ? 90 : 400;
}

function canCallBackOn(day: string, today: string): boolean {
  return day >= today && day <= addDays(today, dayHorizon("contacted"));
}

export function cardReducer(draft: Readonly<CardDraft>, event: Readonly<CardEvent>): CardDraft {
  switch (event.type) {
    case "answer":
      /* A picked day survives a change of answer. No answer ever supplies a day of its own. A
         contact answer presumes Call again, the practice's usual meaning; No call is one press
         away. */
      return {
        answer: event.answer,
        followUp: "call",
        day: canCallBackOn(draft.day, event.today) ? draft.day : "",
      };
    case "followUp":
      return { ...draft, followUp: event.followUp };
    case "day":
      return { ...draft, day: event.day };
    default:
      return draft;
  }
}

/** The strip's answer beside its control: what Save records, in a small
   label and a value. A value still missing names the pick Save waits for,
   so the disabled Save's hint lives here. Days only: the call-again's
   morning or afternoon is the server's to say. Null while nothing is
   answered, when the strip holds its height empty. */
export interface CardReadout {
  readonly label: string;
  readonly value: string;
  readonly missing: boolean;
}

export function cardReadoutFor(draft: Readonly<CardDraft>, today: string): CardReadout | null {
  if (draft.answer === null) return null;
  if (!needsDay(draft)) return { label: "No callback", value: "Request closes", missing: false };
  return canCallBackOn(draft.day, today)
    ? { label: "Call back", value: readoutDay(draft.day), missing: false }
    : { label: "Call back", value: "Pick a day", missing: true };
}

/** What Save records, or null while the draft is incomplete or a booking. */
export function commandFor(
  { answer, followUp, day }: Readonly<CardDraft>,
  today: string,
): RequestCommand | null {
  if (answer === "not_actionable") return { kind: "close_request", reason: "not_actionable" };
  if (!isContact(answer)) return null;
  if (followUp === "none") {
    return {
      kind: "record_contact_and_close",
      outcome: answer === "no_answer" ? "no_answer" : "reached",
    };
  }
  if (!canCallBackOn(day, today)) return null;
  return {
    kind: "record_contact_attempt",
    outcome: answer === "no_answer" ? "no_answer" : "reached_follow_up",
    // Today is this afternoon, any other day its morning.
    callAgain: day === today ? { kind: "this_afternoon" } : { kind: "day", date: day },
  };
}

/* ---- The saved line ---- */

/** The feedback line after a save, in the queue's words. */
export function savedMessage(
  command: RequestCommand,
  name: string,
  callAgainAt: string | null,
  now: Date = new Date(),
): string {
  if (command.kind === "close_request") return `${name} is Closed.`;
  const label = command.outcome === "no_answer" ? ANSWER_LABELS.no_answer : ANSWER_LABELS.contacted;
  if (command.kind === "record_contact_and_close")
    return `${label} recorded for ${name}. Request closed.`;
  return callAgainAt === null
    ? `${label} recorded for ${name}.`
    : `${label} recorded for ${name} — back ${followUpShortLabel(callAgainAt, now)}.`;
}

export interface CardFailure {
  readonly message: string;
  /** The portal could not confirm the outcome: keep the idempotency key and offer Try again. */
  readonly uncertain: boolean;
  /** Someone else moved the request: nothing saved, the line refreshes. */
  readonly refresh: boolean;
}
export function failureFor(code: CommandRejection): CardFailure {
  if (code === "unavailable") {
    return {
      message:
        "The portal could not confirm whether that saved. Check Request history before repeating it; Try again will safely check the same attempt.",
      uncertain: true,
      refresh: false,
    };
  }
  if (code === "stale_version" || code === "illegal_transition") {
    return {
      message:
        "Someone else worked this request just now. Nothing was saved; the line is updating.",
      uncertain: false,
      refresh: true,
    };
  }
  return {
    message: "That did not save. Nothing was recorded, so it is safe to try again.",
    uncertain: false,
    refresh: false,
  };
}
