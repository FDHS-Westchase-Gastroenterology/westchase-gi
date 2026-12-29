import type { PlacementRefusal } from "@/domains/scheduling/contract/grid-contracts";
import { QUARTER_HOUR } from "@/domains/scheduling/hours";
import { resolveAppointmentStart } from "@/platform/time/time";
import { practiceTime, timeRange } from "@/platform/time/week-calendar";
import { minuteClock, minutesBetween } from "@/portal/screens/schedule/grid/week-hours";

import type { DayAppointmentCell, DayCell, ScheduleDay } from "./schedule-day-model";

/* Moving a visit by dragging it on the Day view (issue #354; Figma
   Ypf9ohpRcGWF5C9T9bSvWW, page 02, Ap3): where a drag would land, what the
   grid already knows about that time, and the words the readout says. The
   server answers what the grid cannot see (the provider's types, a closed
   office, buffers) and checks every rule again when the card drops. */

/** What the grid says about a time while the card is over it. */
export type DropVerdict =
  | { readonly kind: "origin" }
  | { readonly kind: "checking" }
  | { readonly kind: "open" }
  | {
      readonly kind: "refused";
      readonly refusal: PlacementRefusal;
      /** The visit already holding the time, when the refusal is slot_booked. */
      readonly conflictId: string | null;
    };

export interface DropTarget {
  readonly lane: number;
  /** Minutes from the grid's top, as a cell's `top`. */
  readonly top: number;
  readonly height: number;
  readonly providerId: string;
  readonly providerName: string;
  /** The office of the working window the start falls in; null outside the provider's hours. */
  readonly locationId: string | null;
  readonly locationName: string;
  readonly date: string;
  /** "14:00", the start a reschedule command carries. */
  readonly time: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly verdict: DropVerdict;
}

/** The provider, office and start a drop asks about; one can_place answer each. */
export function targetKey(
  target: Readonly<Pick<DropTarget, "providerId" | "locationId" | "startsAt">>,
) {
  return `${target.providerId}|${target.locationId ?? ""}|${target.startsAt}`;
}

type Span = Readonly<{ lane: number; top: number; height: number }>;

function overlaps(a: Span, b: Span): boolean {
  return a.lane === b.lane && a.top < b.top + b.height && b.top < a.top + a.height;
}

/** Where a card whose top edge sits `offset` minutes below the grid's top would land in `lane`,
    or null when that start does not exist on the practice's clock. */
export function dropTargetAt(
  view: Readonly<Pick<ScheduleDay, "date" | "start" | "end" | "columns">>,
  cell: Readonly<DayAppointmentCell>,
  lane: number,
  offset: number,
): Omit<DropTarget, "verdict"> | null {
  const column = view.columns.at(lane);
  if (column === undefined) return null;
  const height = minutesBetween(cell.startsAt, cell.endsAt);
  const latest = Math.max(0, view.end - view.start - height);
  const top = Math.min(latest, Math.max(0, Math.round(offset / QUARTER_HOUR) * QUARTER_HOUR));
  const time = minuteClock(view.start + top);
  const startsAt = resolveAppointmentStart({ date: view.date, time });
  if (startsAt === null) return null;
  const at = Date.parse(startsAt);
  const window = column.working.find(
    (range) => Date.parse(range.from) <= at && at < Date.parse(range.until),
  );
  return {
    lane,
    top,
    height,
    providerId: column.providerId,
    providerName: column.name,
    locationId: window?.locationId ?? null,
    locationName: window?.locationName ?? column.place,
    date: view.date,
    time,
    startsAt,
    endsAt: new Date(at + height * 60_000).toISOString(),
  };
}

/** What the grid itself knows: the card's own time, a time already gone, a time outside the
    provider's hours, or a visit already there. Null leaves the answer to the server. */
export function localVerdict(
  cells: readonly DayCell[],
  cell: Readonly<DayAppointmentCell>,
  target: Readonly<Omit<DropTarget, "verdict">>,
  now: number,
): DropVerdict | null {
  if (target.providerId === cell.providerId && target.startsAt === cell.startsAt)
    return { kind: "origin" };
  if (Date.parse(target.startsAt) <= now)
    return { kind: "refused", refusal: "in_past", conflictId: null };
  if (target.locationId === null)
    return { kind: "refused", refusal: "outside_hours", conflictId: null };
  const conflict = cells.find(
    (other) => other.kind === "appointment" && other.id !== cell.id && overlaps(other, target),
  );
  return conflict?.kind === "appointment"
    ? { kind: "refused", refusal: "slot_booked", conflictId: conflict.id }
    : null;
}

/** "Yanessa Ricardo" from "Yanessa Ricardo, APRN": the readout names people, not credentials. */
function bareName(name: string): string {
  return name.split(",")[0].trim();
}

/** "procedure consultations" from "Procedure consultation", "infusion therapies" from
    "Infusion therapy". */
function typePlural(type: string): string {
  const lower = type.toLowerCase();
  if (lower.endsWith("s")) return lower;
  return /[^aeiou]y$/u.test(lower) ? `${lower.slice(0, -1)}ies` : `${lower}s`;
}

const REFUSAL_TEXT: Readonly<
  Record<
    PlacementRefusal,
    (args: { time: string; who: string; type: string; location: string }) => string
  >
> = {
  slot_booked: ({ time, who }) => `${time} with ${who} is booked`,
  type_not_offered: ({ who, type }) => `${who} doesn't see ${typePlural(type)}`,
  outside_hours: ({ time, who }) => `${time} is outside ${who}'s hours`,
  closed_day: ({ location }) => `${location} is closed this day`,
  in_past: ({ time }) => `${time} has already passed`,
};

/** The readout over the target: who and when, or why the card cannot land there. */
export function readoutFor(target: Readonly<DropTarget>, type: string): string {
  const time = practiceTime(target.startsAt);
  if (target.verdict.kind !== "refused") return `${target.providerName} · ${time}`;
  return REFUSAL_TEXT[target.verdict.refusal]({
    time,
    who: bareName(target.providerName),
    type,
    location: target.locationName,
  });
}

/** The lifted card's second line: the time it would land at, then the type. */
export function liftedLine(
  cell: Readonly<DayAppointmentCell>,
  target: Readonly<DropTarget> | null,
): string {
  return target === null
    ? cell.line
    : `${timeRange(target.startsAt, target.endsAt)} · ${cell.type}`;
}

/** A move the server has not confirmed yet, drawn where it landed until the day is read again. */
export interface PendingMove {
  /** The day read the move was made on: a fresh read replaces it. */
  readonly view: ScheduleDay;
  readonly id: string;
  readonly target: DropTarget;
}

/** The day with a dropped card already in its new place, and the open time it covers gone. No
    other visit can be dragged until it is known how that move ended. */
export function withMove(view: Readonly<ScheduleDay>, move: Readonly<PendingMove> | null) {
  if (move === null || move.view !== view) return view;
  const { target } = move;
  const cells: DayCell[] = [];
  for (const cell of view.cells) {
    if (cell.kind !== "appointment") {
      if (!overlaps(cell, target)) cells.push(cell);
    } else if (cell.id !== move.id) {
      cells.push({ ...cell, movable: false });
    } else {
      const range = timeRange(target.startsAt, target.endsAt);
      cells.push({
        ...cell,
        lane: target.lane,
        top: target.top,
        height: target.height,
        providerId: target.providerId,
        providerName: target.providerName,
        startsAt: target.startsAt,
        endsAt: target.endsAt,
        movable: false,
        checkIn: null,
        line: `${range} · ${cell.type}`,
        label: `${cell.name}, ${cell.type.toLowerCase()}, ${practiceTime(target.startsAt)} to ${practiceTime(target.endsAt)}, ${target.providerName}`,
      });
    }
  }
  cells.sort((a, b) => a.top - b.top || a.lane - b.lane);
  return { ...view, cells };
}
