import type {
  SettingsLocation,
  SettingsProvider,
  SettingsType,
} from "@/domains/scheduling/contract/settings-contracts";
import {
  QUARTER_HOUR,
  WEEK_ORDER,
  dayRuns,
  longDay,
  placeName,
  shortDate,
  shortDay,
  weekRank,
} from "@/domains/scheduling/hours";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

/* ---- Picking times and days ---- */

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

/* ---- Providers ---- */

export type WeeklyWindow = SettingsProvider["hours"][number];

/** The provider's week as it stands today: rows in force today, ordered by day and time. */
export function currentHours(
  provider: Readonly<Pick<SettingsProvider, "hours">>,
  today: string,
): WeeklyWindow[] {
  return provider.hours
    .filter((row) => row.validFrom <= today && (row.validTo === null || row.validTo >= today))
    .toSorted((a, b) => weekRank(a.weekday) - weekRank(b.weekday) || a.openMinute - b.openMinute);
}

/** The list row's second line: "Tampa, Lutz · Mon–Fri", or "No weekly hours". */
export function providerSubline(
  hours: readonly WeeklyWindow[],
  locations: readonly SettingsLocation[],
): string {
  if (hours.length === 0) return "No weekly hours";
  const places = locations.flatMap((location) =>
    hours.some((row) => row.locationId === location.id) ? [placeName(location)] : [],
  );
  return `${places.join(", ")} · ${dayRuns(hours.map((row) => row.weekday))}`;
}

/* ---- Appointment types ---- */

/** "30 min", "30 min + 10 after", "30 min + 5 before, 10 after". */
export function visitLength(
  type: Readonly<
    Pick<SettingsType, "durationMinutes" | "bufferBeforeMinutes" | "bufferAfterMinutes">
  >,
): string {
  const extras = [
    type.bufferBeforeMinutes > 0 ? `${String(type.bufferBeforeMinutes)} before` : null,
    type.bufferAfterMinutes > 0 ? `${String(type.bufferAfterMinutes)} after` : null,
  ].filter((part) => part !== null);
  const length = `${String(type.durationMinutes)} min`;
  return extras.length === 0 ? length : `${length} + ${extras.join(", ")}`;
}

/** "Mon, Oct 5 – Fri, Oct 9", or one day alone. */
export function dateRange(first: string, last: string): string {
  return first === last ? shortDate(first) : `${shortDate(first)} – ${shortDate(last)}`;
}

/** The practice dates a time-off row covers, first and last. */
export function timeOffDays(
  entry: Readonly<Pick<SettingsProvider["timeOff"][number], "startsAt" | "endsAt">>,
) {
  const first = practiceDate(new Date(entry.startsAt));
  const last = practiceDate(new Date(new Date(entry.endsAt).getTime() - 1));
  return { first, last: last < first ? first : last };
}

/** Every practice date from `first` to `last`. */
export function datesBetween(first: string, last: string): string[] {
  const days: string[] = [];
  for (let day = first; day <= last && days.length < 400; day = addDays(day, 1)) days.push(day);
  return days;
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

/** "Mondays", or "Mondays and Fridays", or "Mon, Wed and Fri". */
export function weekdayList(weekdays: readonly number[]): string {
  const ordered = WEEK_ORDER.filter((day) => weekdays.includes(day));
  const names =
    ordered.length > 2
      ? ordered.map((day) => shortDay(day))
      : ordered.map((day) => `${longDay(day)}s`);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}
