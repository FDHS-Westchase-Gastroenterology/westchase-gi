import { z } from "zod";

import { PRACTICE_TIME_ZONE } from "./time";

/* The practice's calendar: the one place that reads an instant on the
   practice's clock or a calendar date (YYYY-MM-DD) into words, and the
   Schedule's weeks and their links (issue #345). Everything is read
   through Intl in the practice's zone, never the machine's, so SSR and
   hydration read the same strings and a week that crosses a clock change
   keeps its hours. */

const DAY_MS = 86_400_000;
const WEEK_PARAM = z.iso
  .date()
  .refine((date) => /^2[01]/u.test(date) && new Date(`${date}T12:00:00Z`).getUTCDay() === 0);
const DAY_PARAM = z.iso.date().refine((date) => /^2[01]/u.test(date));

/** An instant, however the caller holds it: a Date, an ISO string, or epoch milliseconds. */
export type Instant = Readonly<Date> | string | number;

/** A reading of instants on the practice's clock, in the Intl fields given. */
export function practiceFormat(
  fields: Readonly<Intl.DateTimeFormatOptions>,
  locale = "en-US",
): (instant: Instant) => string {
  const format = new Intl.DateTimeFormat(locale, { ...fields, timeZone: PRACTICE_TIME_ZONE });
  return (instant) => format.format(new Date(instant));
}

/** A reading of calendar dates (YYYY-MM-DD), which name the same day in every zone. */
export function calendarFormat(
  fields: Readonly<Intl.DateTimeFormatOptions>,
): (date: string) => string {
  const format = new Intl.DateTimeFormat("en-US", { ...fields, timeZone: "UTC" });
  return (date) => format.format(noon(date));
}

/** The practice's date for an instant, "2026-09-17": the form en-CA writes. */
export const practiceDate = practiceFormat({ dateStyle: "short" }, "en-CA");
/** "1:00 PM". */
export const practiceTime = practiceFormat({ hour: "numeric", minute: "2-digit" });
/** "Thu, Sep 17", the practice's day of an instant. */
export const cardDay = practiceFormat({ weekday: "short", month: "short", day: "numeric" });
/** "Sep 17". */
export const monthDay = practiceFormat({ month: "short", day: "numeric" });
/** "Sep 17, 2026". */
export const monthDayYear = practiceFormat({ month: "short", day: "numeric", year: "numeric" });
/** "Thursday, September 17". */
export const fullDay = practiceFormat({ weekday: "long", month: "long", day: "numeric" });

/** "Thu, Sep 17" for a calendar date. */
export const shortDate = calendarFormat({ weekday: "short", month: "short", day: "numeric" });
/** "Tuesday, September 22" for a calendar date. */
export const fullDate = calendarFormat({ weekday: "long", month: "long", day: "numeric" });
/** "Wed, September 16" for a calendar date. */
export const dayTitle = calendarFormat({ weekday: "short", month: "long", day: "numeric" });

const clock = practiceFormat({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const monthName = calendarFormat({ month: "long" });

/** The weekdays, Sunday first, so a weekday number (0 to 6) is its place. */
export const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/** SHORT_WEEKDAYS in full. */
export const LONG_WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function noon(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function addDays(date: string, days: number): string {
  return new Date(noon(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The practice's today shifted by whole days, as an `<input type="date">` value: the bounds the
 * record card and the patient booking card give their day pickers. The server re-validates every
 * resolved instant regardless.
 */
export function practiceLocalDay(offsetDays: number): string {
  return addDays(practiceDate(new Date()), offsetDays);
}

/** The Sunday that starts the practice week holding `now`. */
export function practiceWeekStart(now: Readonly<Date>): string {
  const today = practiceDate(now);
  return addDays(today, -noon(today).getUTCDay());
}

/** A `?week=` value when it names a Sunday the schedule reads, else null. */
export function parseWeekStart(value: string | readonly string[] | undefined): string | null {
  const parsed = WEEK_PARAM.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A `?date=` value when it names a day the schedule reads, else null. */
export function parseDay(value: string | readonly string[] | undefined): string | null {
  const parsed = DAY_PARAM.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The Sunday that starts the week holding `date`. */
export function weekStartOf(date: string): string {
  return addDays(date, -noon(date).getUTCDay());
}

export function shiftWeek(weekStart: string, by: number): string | null {
  return parseWeekStart(addDays(weekStart, by * 7));
}

/** Minutes since the practice day's midnight, 0–1439. */
export function practiceMinute(instant: Instant): number {
  const [hour = 0, minute = 0] = clock(instant).split(":").map(Number);
  return (hour % 24) * 60 + minute;
}

/** An end at midnight is the end of the day it closes. */
export function endMinute(instant: string): number {
  const minute = practiceMinute(instant);
  return minute === 0 ? 24 * 60 : minute;
}

function meridiem(time: string): string {
  return time.slice(-2);
}

/** "1:00 – 1:30 PM", or "11:30 AM – 12:00 PM" across noon. */
export function timeRange(startsAt: string, endsAt: string): string {
  const from = practiceTime(startsAt);
  const until = practiceTime(endsAt);
  return meridiem(from) === meridiem(until)
    ? `${from.slice(0, -3)} – ${until}`
    : `${from} – ${until}`;
}

/** "Wed, Sep 16 · 1:00 – 1:30 PM". */
export function appointmentWhen(startsAt: string, endsAt: string): string {
  return `${cardDay(startsAt)} · ${timeRange(startsAt, endsAt)}`;
}

/** "Wed, Sep 16 at 2:00 PM". */
export function appointmentAt(startsAt: string): string {
  return `${cardDay(startsAt)} at ${practiceTime(startsAt)}`;
}

/** "September 13 – 19", or "September 27 – October 3" across a month. */
export function weekRange(weekStart: string): string {
  const last = addDays(weekStart, 6);
  const from = monthName(weekStart);
  const until = monthName(last);
  const fromDay = Number(weekStart.slice(8));
  const untilDay = Number(last.slice(8));
  return from === until
    ? `${from} ${fromDay} – ${untilDay}`
    : `${from} ${fromDay} – ${until} ${untilDay}`;
}

/** The month the week mostly sits in: the one holding its Wednesday. */
export function monthOfWeek(weekStart: string): string {
  return addDays(weekStart, 3).slice(0, 7);
}
