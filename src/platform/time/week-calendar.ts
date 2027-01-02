import { z } from "zod";

import { addDays, noon, wallTime } from "./practice-clock";
import { appointmentTimeSchema, PRACTICE_TIME_ZONE } from "./time";

/* The practice's calendar: formatting instants and calendar dates in the practice's time zone,
   schedule weeks, and zero-padded HH:MM wall-clock helpers. */

const WEEK_PARAM = z.iso
  .date()
  .refine((date) => /^2[01]/u.test(date) && noon(date).getUTCDay() === 0);
const DAY_PARAM = z.iso.date().refine((date) => /^2[01]/u.test(date));

type Instant = Readonly<Date> | string | number;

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

export const practiceDate = practiceFormat({ dateStyle: "short" }, "en-CA");
export const practiceTime = practiceFormat({ hour: "numeric", minute: "2-digit" });
export const cardDay = practiceFormat({ weekday: "short", month: "short", day: "numeric" });
export const monthDay = practiceFormat({ month: "short", day: "numeric" });
export const monthDayYear = practiceFormat({ month: "short", day: "numeric", year: "numeric" });
export const fullDay = practiceFormat({ weekday: "long", month: "long", day: "numeric" });

export const shortDate = calendarFormat({ weekday: "short", month: "short", day: "numeric" });
export const fullDate = calendarFormat({ weekday: "long", month: "long", day: "numeric" });
export const dayTitle = calendarFormat({ weekday: "short", month: "long", day: "numeric" });

const monthName = calendarFormat({ month: "long" });
const CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
});

export const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const LONG_WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export { addDays, noon };

export const practiceLocalDay = (offsetDays: number): string =>
  addDays(practiceDate(new Date()), offsetDays);

export const weekStartOf = (date: string): string => addDays(date, -noon(date).getUTCDay());

export const practiceWeekStart = (now: Readonly<Date>): string => weekStartOf(practiceDate(now));

export const parseWeekStart = (value: string | readonly string[] | undefined): string | null =>
  WEEK_PARAM.safeParse(value).data ?? null;

export const parseDay = (value: string | readonly string[] | undefined): string | null =>
  DAY_PARAM.safeParse(value).data ?? null;

export const shiftWeek = (weekStart: string, by: number): string | null =>
  parseWeekStart(addDays(weekStart, by * 7));

/** Minutes since the practice day's midnight, 0–1439. */
export const practiceMinute = (instant: Instant): number =>
  wallTime(typeof instant === "number" ? instant : new Date(instant).getTime()).minute;

/** An end at midnight is the end of the day it closes. */
export const endMinute = (instant: string): number => {
  const minute = practiceMinute(instant);
  return minute === 0 ? 24 * 60 : minute;
};

/** Zero-padded HH:MM time validation and 12-hour display label ("08:00" -> "8:00 AM"). */
export const timeWithinDay = (time: string): boolean =>
  appointmentTimeSchema.safeParse(time).success;

export const clockLabel = (time: string): string =>
  CLOCK.format(new Date(Date.UTC(2000, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3, 5)))));

/** "1:00 – 1:30 PM", or "11:30 AM – 12:00 PM" across noon. */
export function timeRange(startsAt: string, endsAt: string): string {
  const from = practiceTime(startsAt);
  const until = practiceTime(endsAt);
  return from.slice(-2) === until.slice(-2)
    ? `${from.slice(0, -3)} – ${until}`
    : `${from} – ${until}`;
}

export const appointmentWhen = (startsAt: string, endsAt: string): string =>
  `${cardDay(startsAt)} · ${timeRange(startsAt, endsAt)}`;

export const appointmentAt = (startsAt: string): string =>
  `${cardDay(startsAt)} at ${practiceTime(startsAt)}`;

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

export const monthOfWeek = (weekStart: string): string => addDays(weekStart, 3).slice(0, 7);
