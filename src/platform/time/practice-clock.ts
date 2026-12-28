import { PRACTICE_TIME_ZONE } from "./time";

/* The practice's wall clock as plain arithmetic, for work that reads it thousands of times: laying
   weekly hours on dates and stepping through a day's possible starts. */

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 1440;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const noon = (date: string): Date => new Date(`${date}T12:00:00Z`);

export const addDays = (date: string, days: number): string =>
  new Date(noon(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wall = new Intl.DateTimeFormat("en-US", {
  timeZone: PRACTICE_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
});

/** How far the practice's clock is from UTC, by the hour: it changes only at the top of one. */
const offsets = new Map<number, number>();

function offsetAt(instant: number): number {
  const hour = Math.floor(instant / HOUR_MS);
  const known = offsets.get(hour);
  if (known !== undefined) return known;
  const parts = new Map(
    wall.formatToParts(hour * HOUR_MS).map(({ type, value }) => [type, Number(value)]),
  );
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? Number.NaN;
  const shown = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"));
  const offset = shown - hour * HOUR_MS;
  // A long-lived server meets every hour of many years; a forgotten one is only computed again.
  if (offsets.size > 50_000) offsets.clear();
  offsets.set(hour, offset);
  return offset;
}

/** An instant as records and answers carry it. */
export const isoAt = (instant: number) => new Date(instant).toISOString();

interface WallTime {
  readonly date: string;
  /** Minutes since the clock showed midnight. */
  readonly minute: number;
}

export function wallTime(instant: number): WallTime {
  const shown = new Date(instant + offsetAt(instant)).toISOString();
  return {
    date: shown.slice(0, 10),
    minute: Number(shown.slice(11, 13)) * 60 + Number(shown.slice(14, 16)),
  };
}

/**
 * The instant the clock shows `minute` minutes past midnight on a date; 1440 is the next midnight.
 * A time the clock skips in spring is the same time an hour on, and one it repeats in autumn is
 * its first showing, which is how Medplum lays weekly hours on a date.
 */
export function instantAt(date: string, minute: number): number {
  const shown = Date.parse(`${date}T00:00:00Z`) + minute * MINUTE_MS;
  const daylight = shown + 4 * HOUR_MS;
  return offsetAt(daylight) === -4 * HOUR_MS ? daylight : shown + 5 * HOUR_MS;
}

export const dayStart = (date: string) => instantAt(date, 0);
export const dayEnd = (date: string) => dayStart(addDays(date, 1));
export const daySpan = (date: string) => ({ from: dayStart(date), until: dayEnd(date) });

/** 0 for Sunday. */
export const weekdayOf = (date: string) => noon(date).getUTCDay();

/** Every date from the first to the last, both included. */
export function datesBetween(first: string, last: string): readonly string[] {
  const dates: string[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) dates.push(date);
  return dates;
}

/** Whether the clock shows this time once on its date, so that naming it names one instant. */
export function isShownOnce(instant: number): boolean {
  const before = offsetAt(instant - HOUR_MS);
  const now = offsetAt(instant);
  const after = offsetAt(instant + HOUR_MS);
  // In the first showing of the repeated hour the clock is about to go back; in the second it has.
  return after >= now && before <= now;
}

/** The first instant from here on when the clock shows a multiple of `step` minutes. */
export function onGrid(instant: number, step: number): number {
  let candidate = Math.ceil(instant / MINUTE_MS) * MINUTE_MS;
  for (;;) {
    const { date, minute } = wallTime(candidate);
    const past = minute % step;
    if (past === 0) return candidate;
    // The grid starts again at midnight, and a clock change moves it by whole hours.
    const next = candidate + (step - past) * MINUTE_MS;
    const midnight = dayEnd(date);
    const change = (Math.floor(candidate / HOUR_MS) + 1) * HOUR_MS;
    const shifts = offsetAt(change) !== offsetAt(candidate);
    candidate = Math.min(next, midnight, shifts ? change : next);
  }
}
