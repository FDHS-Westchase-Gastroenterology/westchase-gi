import type { SettingsProvider } from "@/domains/scheduling/contract/settings-contracts";
import { QUARTER_HOUR, weekRank } from "@/domains/scheduling/hours";
import { shortDate } from "@/platform/time/week-calendar";

/** Every quarter hour of the day, both midnights included. */
export const QUARTERS = Array.from(
  { length: (24 * 60) / QUARTER_HOUR + 1 },
  (_, i) => i * QUARTER_HOUR,
);

export interface DateSpan {
  /** Both empty until a day is picked. */
  readonly from: string;
  readonly to: string;
}

export function isOneDay(span: DateSpan): boolean {
  return span.from !== "" && span.from === span.to;
}

export type WeeklyWindow = SettingsProvider["hours"][number];

/** Rows in force on `date`, ordered by weekday (Monday first) then start minute. */
export function hoursOn(hours: readonly WeeklyWindow[], date: string): WeeklyWindow[] {
  return hours
    .filter((row) => row.validFrom <= date && (row.validTo === null || row.validTo >= date))
    .toSorted((a, b) => weekRank(a.weekday) - weekRank(b.weekday) || a.openMinute - b.openMinute);
}

/** Ensures `value` appears in an ascending numeric option list. */
export function includeValue(choices: readonly number[], value: number): number[] {
  return choices.includes(value) ? [...choices] : [...choices, value].toSorted((a, b) => a - b);
}

/** Order-independent equality over schedule items keyed by `keyOf`. */
export function sameSchedule<Item>(
  a: readonly Item[],
  b: readonly Item[],
  keyOf: (item: Item) => string,
): boolean {
  return a.map(keyOf).toSorted().join(",") === b.map(keyOf).toSorted().join(",");
}

/** "Mon, Oct 5 – Fri, Oct 9", or one day alone. */
export function dateRange(first: string, last: string): string {
  return first === last ? shortDate(first) : `${shortDate(first)} – ${shortDate(last)}`;
}

/** "4 appointments are booked on these days." */
export function bookedCount(count: number, span: "these days" | "this day"): string {
  return count === 1
    ? `1 appointment is booked on ${span}.`
    : `${String(count)} appointments are booked on ${span}.`;
}

/** "1 appointment", "3 appointments". */
export function appointmentCount(count: number): string {
  return count === 1 ? "1 appointment" : `${String(count)} appointments`;
}

/** "1 appointment needs a new time", "3 appointments need a new time". */
export function needsNewTimeLabel(count: number): string {
  return `${appointmentCount(count)} need${count === 1 ? "s" : ""} a new time`;
}
