import {
  CLOSURE_REASON_LABELS,
  CONTACT_COMPLETION_LABELS,
  CONTACT_OUTCOME_LABELS,
  followUpWhenLabel,
  formatPhoneForDisplay,
  localeLabel,
  stateLabel,
  telHref,
} from "@/domains/requests/contract/format";
import type { FullRecord } from "@/domains/requests/contract/record";
import type { HistoryEntry } from "@/domains/requests/contract/workflow";
import { cardDay, monthDay, practiceDate, practiceFormat } from "@/platform/time/week-calendar";

/* What the full-record sheet and the printed page say about a record,
   derived from the record alone: contact phone parts, origin, actor names,
   history wording, call-attempt count, latest note, dated one-line rows,
   and request details summary. Pure and server-safe so Home's sheet and
   the print route share one source of truth. */

/** A stored phone as the contact row reads it: its tel: link and how it is shown. */
export function phoneParts(phone: string | null): {
  readonly tel: string | null;
  readonly phoneDisplay: string;
} {
  if (phone === null || phone.trim() === "") return { tel: null, phoneDisplay: "" };
  return { tel: telHref(phone), phoneDisplay: formatPhoneForDisplay(phone) };
}

/** How the history names a notification email that nobody saw arrive. */
const UNDELIVERED = {
  failed: "Notification email failed",
  unconfirmed: "Notification email not confirmed",
} as const;

/** The origin a website submission reads as. */
export const WEBSITE_ORIGIN = "Website form";

/** Where the request came from is the `created` entry of its history. */
export function originLabel(record: FullRecord): string {
  for (const entry of record.history) {
    if (entry.kind === "created") {
      return entry.origin === "staff" ? "Added by staff" : WEBSITE_ORIGIN;
    }
  }
  return "Not recorded";
}

export function actorLabel(names: FullRecord["actorNames"], actor: string): string {
  const key = actor.trim().toLowerCase();
  if (!Object.hasOwn(names, key)) return actor;
  const name = names[key];
  return name !== "" ? name : actor;
}

export const exactTimeLabel = practiceFormat({
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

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

interface HistoryEvent {
  readonly icon: HistoryIcon;
  readonly text: string;
}

type WordedEntry = Exclude<HistoryEntry, { kind: "contact_attempt" | "note" }>;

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
      if (entry.outcome === "accepted") {
        return { icon: "dot", text: `Notification email accepted for delivery — ${recipient}` };
      }
      return { icon: "alert", text: `${UNDELIVERED[entry.outcome]} — ${recipient}` };
    }
  }
  return null;
}

interface HistoryFact {
  readonly key: string;
  readonly value: string;
}

interface HistoryDetail {
  readonly heading: string;
  readonly body: string | null;
  readonly note: boolean;
  readonly byline: string | null;
  readonly facts: readonly HistoryFact[];
}

type HistoryEmphasis = "attention" | "strong" | "ink" | "muted";

export interface HistoryRow {
  readonly id: string;
  readonly icon: HistoryIcon;
  readonly emphasis: HistoryEmphasis;
  readonly lead: string;
  readonly rest: string;
  readonly undone: boolean;
  readonly at: string;
  readonly detail: HistoryDetail;
}

export interface HistoryDay {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly HistoryRow[];
}

export interface LatestNote {
  readonly id: string;
  readonly text: string;
  readonly byline: string;
}

export interface PrintedHistoryRow {
  readonly id: string;
  readonly day: string;
  readonly event: string;
  readonly who: string | null;
  readonly undone: boolean;
}

export interface RecordSections {
  readonly attempts: number;
  readonly latestNote: LatestNote | null;
  readonly notes: readonly LatestNote[];
  readonly printedHistory: readonly PrintedHistoryRow[];
  readonly days: readonly HistoryDay[];
  readonly rowCount: number;
}

type Names = FullRecord["actorNames"];

function byline(names: Names, actor: string, at: string): string {
  return `${actorLabel(names, actor)} · ${exactTimeLabel(at)}`;
}

function byFacts(names: Names, actor: string | null, at: string): HistoryFact[] {
  const facts: HistoryFact[] = [];
  if (actor !== null) facts.push({ key: "By", value: actorLabel(names, actor) });
  facts.push({ key: "When", value: exactTimeLabel(at) });
  return facts;
}

const ATTEMPT_ICONS = {
  no_answer: "no-answer",
  voicemail: "voicemail",
  reached_follow_up: "reached",
} as const satisfies Record<keyof typeof CONTACT_OUTCOME_LABELS, HistoryIcon>;

const HEADINGS = {
  "no-answer": CONTACT_OUTCOME_LABELS.no_answer,
  voicemail: CONTACT_OUTCOME_LABELS.voicemail,
  reached: CONTACT_OUTCOME_LABELS.reached_follow_up,
  note: "Note",
  closed: "Closed",
  booked: "Scheduled",
  undo: "Undo",
  reopened: "Reopened",
  alert: "Notification email",
  dot: "Recorded",
} as const satisfies Record<HistoryIcon, string>;

function rowFor(
  entry: HistoryEntry,
  record: Readonly<Pick<FullRecord, "actorNames" | "phone">>,
  isUndoneAttempt: (id: string) => boolean,
): HistoryRow | null {
  const names = record.actorNames;
  if (entry.kind === "contact_attempt") {
    const icon = ATTEMPT_ICONS[entry.outcome];
    const next = entry.callAgainAt !== null && entry.callAgainAt !== "" ? entry.callAgainAt : null;
    return {
      id: entry.id,
      icon,
      emphasis: entry.outcome === "reached_follow_up" ? "strong" : "muted",
      lead: CONTACT_OUTCOME_LABELS[entry.outcome],
      rest: next === null ? " · no call-again day" : ` · next call ${monthDay(next)}`,
      undone: isUndoneAttempt(entry.id),
      at: entry.at,
      detail: {
        heading: HEADINGS[icon],
        body: null,
        note: false,
        byline: null,
        facts: [
          { key: "Next call", value: next === null ? "No call-again day set" : cardDay(next) },
          { key: "Number", value: formatPhoneForDisplay(record.phone) },
          ...byFacts(names, entry.actor, entry.at),
        ],
      },
    };
  }
  if (entry.kind === "note") {
    const text = entry.text.trim();
    return {
      id: entry.id,
      icon: "note",
      emphasis: "ink",
      lead: text,
      rest: "",
      undone: false,
      at: entry.at,
      detail: {
        heading: HEADINGS.note,
        body: text,
        note: true,
        byline: byline(names, entry.actor, entry.at),
        facts: [],
      },
    };
  }
  const event = historyEvent(entry);
  if (event === null) return null;
  const actor = entry.kind === "created" || entry.kind === "delivery" ? null : entry.actor;
  const undelivered =
    entry.kind === "delivery" && entry.outcome !== "accepted" ? UNDELIVERED[entry.outcome] : null;
  const failed = entry.kind === "delivery" && undelivered !== null ? entry.recipient.trim() : null;
  return {
    id: entry.kind === "created" ? "created" : entry.id,
    icon: event.icon,
    emphasis: failed !== null ? "attention" : actor === null ? "muted" : "ink",
    lead: undelivered ?? event.text,
    rest: failed === null ? "" : ` · ${failed === "" ? "recipient unavailable" : failed}`,
    undone: "undone" in entry && entry.undone,
    at: entry.at,
    detail: {
      heading: HEADINGS[event.icon],
      body: event.text,
      note: false,
      byline: null,
      facts: byFacts(names, actor, entry.at),
    },
  };
}

const PAIRING_WINDOW = 60_000;

export function undoneAttemptIds(history: readonly HistoryEntry[]): (id: string) => boolean {
  const claimed = new Set<string>();
  for (const move of history) {
    if (move.kind !== "transition" || move.command !== "record_contact_attempt" || !move.undone)
      continue;
    const at = Date.parse(move.at);
    let nearest: { id: string; gap: number } | null = null;
    for (const attempt of history) {
      if (attempt.kind !== "contact_attempt" || attempt.actor !== move.actor) continue;
      if (claimed.has(attempt.id)) continue;
      const gap = Math.abs(Date.parse(attempt.at) - at);
      if (gap <= PAIRING_WINDOW && (nearest === null || gap < nearest.gap))
        nearest = { id: attempt.id, gap };
    }
    if (nearest !== null) claimed.add(nearest.id);
  }
  return (id) => claimed.has(id);
}

export function recordSections(record: FullRecord): RecordSections {
  let attempts = 0;
  const notes: LatestNote[] = [];
  const printedHistory: PrintedHistoryRow[] = [];
  const days: { key: string; label: string; rows: HistoryRow[] }[] = [];
  let rowCount = 0;
  const isUndoneAttempt = undoneAttemptIds(record.history);

  for (const entry of record.history) {
    if (entry.kind === "note") {
      const text = entry.text.trim();
      if (text !== "") {
        notes.push({
          id: entry.id,
          text,
          byline: byline(record.actorNames, entry.actor, entry.at),
        });
      }
    } else if (entry.kind === "contact_attempt") {
      const undone = isUndoneAttempt(entry.id);
      if (!undone) attempts += 1;
      const next =
        entry.callAgainAt !== null && entry.callAgainAt !== ""
          ? ` · call again ${cardDay(entry.callAgainAt)}`
          : " · no call-again day";
      printedHistory.push({
        id: entry.id,
        day: cardDay(entry.at),
        event: `${CONTACT_OUTCOME_LABELS[entry.outcome]}${next}`,
        who: actorLabel(record.actorNames, entry.actor),
        undone,
      });
    } else if (
      entry.kind === "contact_completed" ||
      entry.kind === "transition" ||
      entry.kind === "undo"
    ) {
      const event = historyEvent(entry);
      if (event !== null) {
        printedHistory.push({
          id: entry.id,
          day: cardDay(entry.at),
          event: event.text,
          who: actorLabel(record.actorNames, entry.actor),
          undone: "undone" in entry && entry.undone,
        });
      }
    }
    const row = rowFor(entry, record, isUndoneAttempt);
    if (row === null) continue;
    const key = practiceDate(row.at);
    const last = days.at(-1);
    if (last?.key === key) last.rows.push(row);
    else days.push({ key, label: cardDay(row.at), rows: [row] });
    rowCount += 1;
  }

  return { attempts, latestNote: notes.at(0) ?? null, notes, printedHistory, days, rowCount };
}

export function attemptsLabel(attempts: number): string | null {
  if (attempts === 0) return null;
  return attempts === 1 ? "1 attempt" : `${attempts} attempts`;
}

export function detailsSummary(record: FullRecord): string {
  const origin = originLabel(record);
  const parts = [
    origin === WEBSITE_ORIGIN ? "Website" : origin === "Not recorded" ? null : origin,
    localeLabel(record.locale),
    `received ${cardDay(record.createdAt)}`,
  ];
  return parts.filter((part) => part !== null).join(" · ");
}
