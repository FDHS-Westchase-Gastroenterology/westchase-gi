import { holds, overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import {
  dayEnd,
  dayStart,
  isShownOnce,
  isoAt,
  MINUTE_MS,
  onGrid,
  wallTime,
} from "@/platform/time/practice-clock";

import type { PlacementRefusal } from "./contract/grid-contracts";

/* Pure scheduling timing, placement, and open-fit math shared by server reads/commands and client
   schedule grids so drag validation and open-time booking run identically without per-hover RPCs. */

/** Openings are named on this grid, whatever the practice books on. */
export const DISPLAY_STEP = 15;

export interface VisitTiming {
  readonly durationMinutes: number;
  readonly bufferBeforeMinutes: number;
  readonly bufferAfterMinutes: number;
}

export interface WorkingSpan extends Span {
  readonly locationId: string;
}

export interface ReservedVisit {
  readonly id: string;
  readonly reservedFrom: number;
  readonly reservedUntil: number;
}

export const visitAt = (
  startsAt: number,
  { durationMinutes }: Pick<VisitTiming, "durationMinutes">,
): Span => ({ from: startsAt, until: startsAt + durationMinutes * MINUTE_MS });

export const reservationFor = (
  startsAt: number,
  { durationMinutes, bufferBeforeMinutes, bufferAfterMinutes }: VisitTiming,
): Span => ({
  from: startsAt - bufferBeforeMinutes * MINUTE_MS,
  until: startsAt + (durationMinutes + bufferAfterMinutes) * MINUTE_MS,
});

const marks = new Map<string, readonly number[]>();

/** Every time a date's clock shows a multiple of `step` minutes, twice for a repeated hour. */
export function marksOn(date: string, step: number): readonly number[] {
  const key = `${date}/${step}`;
  const known = marks.get(key);
  if (known !== undefined) return known;
  const found: number[] = [];
  const end = dayEnd(date);
  for (let mark = onGrid(dayStart(date), step); mark < end; mark = onGrid(mark + MINUTE_MS, step)) {
    found.push(mark);
  }
  if (marks.size > 5000) marks.clear();
  marks.set(key, found);
  return found;
}

/** Shared placement rules for moving a visit to a provider, office, and start instant. */
export function evaluatePlacement(check: {
  readonly startsAt: number;
  readonly now: number;
  readonly timing: VisitTiming;
  readonly bookable: boolean;
  readonly typeId: string;
  readonly offeredTypeIds: readonly string[];
  readonly closed: boolean;
  readonly withinWorking: boolean;
  readonly otherVisits: readonly ReservedVisit[];
}):
  | { readonly placeable: true; readonly startsAt: string; readonly endsAt: string }
  | {
      readonly placeable: false;
      readonly refusal: PlacementRefusal;
      readonly conflictId?: string;
    } {
  if (check.startsAt <= check.now) return { placeable: false, refusal: "in_past" };
  if (check.closed) return { placeable: false, refusal: "closed_day" };
  if (!check.bookable || !check.offeredTypeIds.includes(check.typeId)) {
    return { placeable: false, refusal: "type_not_offered" };
  }
  if (!check.withinWorking) return { placeable: false, refusal: "outside_hours" };
  const reservation = reservationFor(check.startsAt, check.timing);
  const clash = check.otherVisits.find((visit) =>
    overlaps({ from: visit.reservedFrom, until: visit.reservedUntil }, reservation),
  );
  if (clash !== undefined) {
    return { placeable: false, refusal: "slot_booked", conflictId: clash.id };
  }
  const span = visitAt(check.startsAt, check.timing);
  return { placeable: true, startsAt: isoAt(span.from), endsAt: isoAt(span.until) };
}

/** Checks whether a visit type fits at an open time and finds the earliest later fit that day. */
export function evaluateOpenFit(input: {
  readonly startsAt: number;
  readonly date: string;
  readonly now: number;
  readonly locationId: string;
  readonly type: VisitTiming;
  readonly working: readonly WorkingSpan[];
  readonly otherVisits: readonly Pick<ReservedVisit, "reservedFrom" | "reservedUntil">[];
}): {
  readonly fits: boolean;
  readonly endsAt: string;
  readonly next: { readonly startsAt: string; readonly time: string } | null;
} {
  const atOffice = input.working.filter((span) => span.locationId === input.locationId);
  const fitsAt = (at: number): boolean => {
    if (at <= input.now || !isShownOnce(at)) return false;
    const reservation = reservationFor(at, input.type);
    return (
      atOffice.some((window) => holds(window, reservation)) &&
      !input.otherVisits.some((visit) =>
        overlaps({ from: visit.reservedFrom, until: visit.reservedUntil }, reservation),
      )
    );
  };
  const endsAt = isoAt(visitAt(input.startsAt, input.type).until);
  if (fitsAt(input.startsAt)) return { fits: true, endsAt, next: null };
  const later = marksOn(input.date, DISPLAY_STEP).find(
    (mark) => mark > input.startsAt && fitsAt(mark),
  );
  if (later === undefined) return { fits: false, endsAt, next: null };
  const { minute } = wallTime(later);
  const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  return { fits: false, endsAt, next: { startsAt: isoAt(later), time } };
}
