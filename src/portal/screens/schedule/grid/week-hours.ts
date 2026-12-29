import type { CSSProperties } from "react";

import type { WeekDay } from "@/domains/scheduling/contract/grid-contracts";
import { endMinute, practiceDate, practiceMinute } from "@/platform/time/week-calendar";

/* The schedule grids' hours and shared cell arithmetic (issues #345, #351):
   hour bounds, off-hours shades, cell placement, open-block stretching,
   and now-line offset. Server-safe. */

export const cssVars = (
  values: Readonly<Record<`--${string}`, number>>,
): CSSProperties & Record<`--${string}`, string | number> => ({ ...values });

export const cellKey = (
  cell: Readonly<
    | { readonly kind: "appointment"; readonly id: string }
    | { readonly kind: "open"; readonly key: string }
  >,
): string => (cell.kind === "appointment" ? cell.id : cell.key);

export interface WeekSpan {
  readonly top: number;
  readonly height: number;
}

type Hours = Pick<WeekDay, "working" | "appointments">;

interface HourBounds {
  readonly start: number;
  readonly end: number;
}

/** A grid's first and last minute, and a mark on each hour, in minutes from its top. */
export interface GridHours extends HourBounds {
  readonly hours: readonly { readonly minute: number; readonly label: string }[];
}

const DEFAULT_HOURS = { start: 8 * 60, end: 17 * 60 } as const;

function hourBounds(days: readonly Hours[]): HourBounds {
  let start = Infinity;
  let end = -Infinity;
  for (const day of days) {
    for (const range of day.working) {
      start = Math.min(start, practiceMinute(range.from));
      end = Math.max(end, endMinute(range.until));
    }
    for (const appointment of day.appointments) {
      start = Math.min(start, practiceMinute(appointment.startsAt));
      end = Math.max(end, endMinute(appointment.endsAt));
    }
  }
  if (!Number.isFinite(start)) return DEFAULT_HOURS;
  return { start: Math.floor(start / 60) * 60, end: Math.min(24 * 60, Math.ceil(end / 60) * 60) };
}

function hourLabel(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 === 0 ? 12 : hour % 12} ${suffix}`;
}

export function gridHours(days: readonly Hours[]): GridHours {
  const { start, end } = hourBounds(days);
  const hours: { minute: number; label: string }[] = [];
  for (let minute = start; minute <= end; minute += 60)
    hours.push({ minute: minute - start, label: hourLabel(minute) });
  return { start, end, hours };
}

export function minutesBetween(startsAt: string, endsAt: string): number {
  return Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000);
}

/** Practice-local "HH:MM" for a minute offset from midnight. */
export function minuteClock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function shadesFor(
  day: Readonly<Pick<Hours, "working">>,
  { start, end }: HourBounds,
): WeekSpan[] {
  const working = day.working
    .map((range) => ({ from: practiceMinute(range.from), until: endMinute(range.until) }))
    .toSorted((a, b) => a.from - b.from);
  const shades: WeekSpan[] = [];
  let cursor = start;
  for (const range of working) {
    const from = Math.max(start, range.from);
    if (from > cursor) shades.push({ top: cursor - start, height: from - cursor });
    cursor = Math.max(cursor, Math.min(end, range.until));
  }
  if (cursor < end) shades.push({ top: cursor - start, height: end - cursor });
  return shades;
}

/** A cell's top and height, clipped to the grid and never under 15 minutes. */
export function place(startsAt: string, endsAt: string, { start, end }: HourBounds) {
  const from = Math.max(start, practiceMinute(startsAt));
  const until = Math.min(end, endMinute(endsAt));
  return { top: from - start, height: Math.max(until - from, 15) };
}

interface OpeningContext {
  readonly working: readonly Readonly<{ from: string; until: string }>[];
  readonly appointments: readonly Readonly<{ startsAt: string }>[];
  readonly open: readonly Readonly<{ startsAt: string; endsAt: string }>[];
}

export function openUntil(
  opening: Readonly<{ startsAt: string; endsAt: string }>,
  day: Readonly<OpeningContext>,
): string {
  const from = Date.parse(opening.startsAt);
  let until = Infinity;
  for (const other of day.open) {
    const at = Date.parse(other.startsAt);
    if (at > from) until = Math.min(until, at);
  }
  for (const appointment of day.appointments) {
    const at = Date.parse(appointment.startsAt);
    if (at > from) until = Math.min(until, at);
  }
  for (const range of day.working) {
    const end = Date.parse(range.until);
    if (Date.parse(range.from) <= from && end > from) until = Math.min(until, end);
  }
  return Number.isFinite(until) && until > Date.parse(opening.endsAt)
    ? new Date(until).toISOString()
    : opening.endsAt;
}

/** Minutes from the grid's top to now on `date`, or null off that day or the grid. */
export function nowOffset(now: number, date: string, start: number, end: number): number | null {
  const instant = new Date(now);
  if (practiceDate(instant) !== date) return null;
  const minute = practiceMinute(instant.toISOString());
  return minute < start || minute > end ? null : minute - start;
}
