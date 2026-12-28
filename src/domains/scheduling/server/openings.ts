import { holds, joined, overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import {
  dayEnd,
  dayStart,
  isShownOnce,
  MINUTE_MS,
  onGrid,
  wallTime,
} from "@/platform/time/practice-clock";

import { reservationFor, takenAt, windowsOn } from "./hours-rules";
import type { Hours, Timing } from "./model";

/* When a visit can start. A start is open when its reservation fits inside one window of the
   provider's hours at the office, on a day the office is open, clear of time off and of every
   other visit the provider has at any office. */

/** Openings are named on this grid, whatever the practice books on. */
export const DISPLAY_STEP = 15;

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

/** One provider's time at one office. */
export interface Place {
  readonly hours: Hours;
  readonly officeId: string;
  /** The dates the office is closed. */
  readonly closed: ReadonlySet<string>;
  /** What the provider's visits hold at any office, preparation included. */
  readonly held: readonly Span[];
}

/** The starts on some dates that are open to a visit, on a grid of `step` minutes. */
export function startsAt(
  { hours, officeId, closed, held }: Place,
  timing: Timing,
  {
    dates,
    step,
    now,
  }: { readonly dates: readonly string[]; readonly step: number; readonly now: number },
): readonly number[] {
  const taken = joined([...held, ...takenAt(hours, officeId)]);
  const windows = new Map<string, readonly Span[]>();
  const windowsFor = (date: string) => {
    const known = windows.get(date) ?? windowsOn(hours, officeId, date);
    windows.set(date, known);
    return known;
  };
  return dates
    .filter((date) => !closed.has(date))
    .flatMap((date) =>
      marksOn(date, step).filter((mark) => {
        // A time the clock shows twice cannot be named, so it cannot be booked.
        if (mark <= now || !isShownOnce(mark)) return false;
        const reservation = reservationFor(mark, timing);
        return (
          windowsFor(wallTime(reservation.from).date).some((window) =>
            holds(window, reservation),
          ) && !taken.some((span) => overlaps(span, reservation))
        );
      }),
    );
}

export interface Opening {
  readonly officeId: string;
  readonly startsAt: number;
}

/**
 * Openings that could all be booked: each begins no earlier than the one before it ends, and at
 * least one booking interval later. The same time at two offices is one opening.
 */
export function inTurn(
  openings: readonly Opening[],
  timing: Timing,
  interval: number,
): readonly Opening[] {
  let until = Number.NEGATIVE_INFINITY;
  return openings
    .toSorted((a, b) => a.startsAt - b.startsAt || (a.officeId < b.officeId ? -1 : 1))
    .filter((opening) => {
      const reservation = reservationFor(opening.startsAt, timing);
      if (reservation.from < until) return false;
      until = Math.max(reservation.until, opening.startsAt + interval * MINUTE_MS);
      return true;
    });
}
