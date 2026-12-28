import { holds, overlaps, shared, without } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import {
  dayEnd,
  daySpan,
  instantAt,
  MINUTE_MS,
  wallTime,
  weekdayOf,
} from "@/platform/time/practice-clock";
import { addDays } from "@/platform/time/week-calendar";

import type { Exception, Hours, OfficeDay, Timing } from "./model";
import type { HoursRow } from "./records/provider-record";

/* When a provider works, from their weekly windows and what was changed for single days. */

export const isValidOn = (row: Pick<HoursRow, "validFrom" | "validTo">, date: string) =>
  row.validFrom <= date && (row.validTo === null || row.validTo >= date);

/** The weekly windows that hold on a date. */
export const rowsOn = (rows: readonly HoursRow[], date: string): readonly HoursRow[] => {
  const weekday = weekdayOf(date);
  return rows.filter((row) => row.weekday === weekday && isValidOn(row, date));
};

export const windowOn = (
  date: string,
  { openMinute, closeMinute }: Pick<OfficeDay, "closeMinute" | "openMinute">,
): Span => ({ from: instantAt(date, openMinute), until: instantAt(date, closeMinute) });

/** When a visit that starts at an instant takes place. */
export const visitAt = (
  startsAt: number,
  { durationMinutes }: Pick<Timing, "durationMinutes">,
): Span => ({ from: startsAt, until: startsAt + durationMinutes * MINUTE_MS });

/** What a visit takes of its provider's time: itself, and what is kept clear around it. */
export const reservationFor = (
  startsAt: number,
  { durationMinutes, bufferBeforeMinutes, bufferAfterMinutes }: Timing,
): Span => ({
  from: startsAt - bufferBeforeMinutes * MINUTE_MS,
  until: startsAt + (durationMinutes + bufferAfterMinutes) * MINUTE_MS,
});

const isAt = (exception: Exception, officeId: string) =>
  exception.officeId === null || exception.officeId === officeId;

/**
 * The windows a reservation at an office may fall in on a date, each on its own: a reservation
 * fits inside one window, never across two that happen to touch.
 */
export function windowsOn(
  { rows, exceptions }: Hours,
  officeId: string,
  date: string,
): readonly Span[] {
  return [
    ...rowsOn(rows, date)
      .filter((row) => row.officeId === officeId)
      .map((row) => windowOn(date, row)),
    ...exceptions.filter(({ kind, officeId: at }) => kind === "available" && at === officeId),
  ];
}

export const takenAt = ({ exceptions }: Hours, officeId: string): readonly Span[] =>
  exceptions.filter((exception) => exception.kind === "unavailable" && isAt(exception, officeId));

/** Whether a reservation may be held at an office, by the hours of the day it begins on. */
export function allows(hours: Hours, officeId: string, reservation: Span): boolean {
  const { date } = wallTime(reservation.from);
  return (
    windowsOn(hours, officeId, date).some((window) => holds(window, reservation)) &&
    !takenAt(hours, officeId).some((taken) => overlaps(taken, reservation))
  );
}

/** One stretch of a day at an office, in minutes from its midnight. */
interface DayWindow {
  readonly officeId: string;
  readonly openMinute: number;
  readonly closeMinute: number;
}

const toMinutes = (date: string, { from, until }: Span) => ({
  openMinute: wallTime(from).minute,
  closeMinute: until >= dayEnd(date) ? 1440 : wallTime(until).minute,
});

const inOrder = (windows: readonly DayWindow[]) =>
  windows.toSorted(
    (a, b) =>
      a.openMinute - b.openMinute ||
      a.closeMinute - b.closeMinute ||
      a.officeId.localeCompare(b.officeId),
  );

/** When a provider was given time at an office on a day, before anything is taken out of it. */
export const givenAt = (hours: Hours, officeId: string, date: string): readonly Span[] =>
  shared(windowsOn(hours, officeId, date), [daySpan(date)]);

function openTime(
  hours: Hours,
  officeId: string,
  date: string,
  isTaken: (exception: Exception) => boolean,
): readonly Span[] {
  const taken = hours.exceptions.filter(
    (exception) =>
      exception.kind === "unavailable" && isAt(exception, officeId) && isTaken(exception),
  );
  return without(givenAt(hours, officeId, date), taken);
}

const layer = (
  hours: Hours,
  officeIds: readonly string[],
  date: string,
  isTaken: (exception: Exception) => boolean,
) =>
  inOrder(
    officeIds.flatMap((officeId) =>
      openTime(hours, officeId, date, isTaken).map((span) => ({
        officeId,
        ...toMinutes(date, span),
      })),
    ),
  );

/** The hours someone set for a day: weekly and one-off windows, before time off and closed days. */
export const dayLayer = (hours: Hours, officeIds: readonly string[], date: string) =>
  layer(hours, officeIds, date, ({ reason }) => reason === null);

/** When a provider works at an office on a day, less everything that takes them away. A closed day
 * is the office's to say. */
export const workingAt = (hours: Hours, officeId: string, date: string): readonly Span[] =>
  openTime(hours, officeId, date, () => true);

/**
 * The hours set for the part of a day before the current quarter of an hour, which are history. A
 * day still to come has none.
 */
export function pastLayer(
  hours: Hours,
  officeIds: readonly string[],
  { date, now }: { readonly date: string; readonly now: number },
): readonly DayWindow[] {
  const { date: today, minute } = wallTime(now);
  if (date > today) return [];
  const passed = date < today ? 1440 : minute - (minute % 15);
  return dayLayer(hours, officeIds, date)
    .filter(({ openMinute }) => openMinute < passed)
    .map((window) => ({ ...window, closeMinute: Math.min(window.closeMinute, passed) }));
}

/** A stretch of days over which the weekly windows stay the same. */
export interface HoursPeriod {
  readonly from: string;
  /** The first day it no longer holds; null while nothing is planned after it. */
  readonly until: string | null;
  readonly rows: readonly HoursRow[];
}

/** The weekly windows as periods, from the one that holds today on. */
export function periodsFrom(rows: readonly HoursRow[], today: string): readonly HoursPeriod[] {
  const edges = [
    ...new Set(
      rows.flatMap(({ validFrom, validTo }) =>
        validTo === null ? [validFrom] : [validFrom, addDays(validTo, 1)],
      ),
    ),
  ].toSorted((a, b) => a.localeCompare(b));
  return edges.flatMap((from, index) => {
    const until = edges.at(index + 1) ?? null;
    const held = rows.filter((row) => isValidOn(row, from));
    return (until === null || until > today) && held.length > 0
      ? [{ from, until, rows: held }]
      : [];
  });
}

/** Whether two sets of weekly windows open the same time, whatever ids and dates they carry. */
export const sameWeek = (
  a: readonly Omit<HoursRow, "id" | "validFrom" | "validTo">[],
  b: readonly Omit<HoursRow, "id" | "validFrom" | "validTo">[],
) => {
  const keys = (rows: typeof a) =>
    rows
      .map((row) =>
        [row.officeId, row.weekday, row.openMinute, row.closeMinute, row.followsOffice].join("|"),
      )
      .toSorted((left, right) => left.localeCompare(right));
  const others = keys(b);
  const own = keys(a);
  return own.length === others.length && own.every((key, index) => key === others[index]);
};
