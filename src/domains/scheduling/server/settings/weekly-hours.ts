import { randomUUID } from "node:crypto";

import { sameWeek } from "@/domains/scheduling/server/hours-rules";
import type { OfficeDay } from "@/domains/scheduling/server/model";
import type { Practice } from "@/domains/scheduling/server/practice";
import type { OfficeRecord } from "@/domains/scheduling/server/records/office-record";
import type { HoursRow } from "@/domains/scheduling/server/records/provider-record";
import { addDays } from "@/platform/time/week-calendar";

/* A provider's weekly hours as a change leaves them. Days that have passed keep the hours they
   had: a window that began earlier ends the day before the change. */

interface AskedDay extends OfficeDay {
  readonly locationId: string;
  readonly followsOffice?: boolean | undefined;
}
type WeekDay = Omit<HoursRow, "id" | "validFrom" | "validTo">;

const officeDay = ({ hours }: Pick<OfficeRecord, "hours">, weekday: number) =>
  hours.find((day) => day.weekday === weekday);

/** Whether an office is open for a whole window. One with no hours of its own sets no limit. */
const officeAllows = (
  office: Pick<OfficeRecord, "hours">,
  { weekday, openMinute, closeMinute }: OfficeDay,
): boolean => {
  const day = officeDay(office, weekday);
  return (
    office.hours.length === 0 ||
    (day !== undefined && day.openMinute <= openMinute && day.closeMinute >= closeMinute)
  );
};

/** A week with the office's own times on the days that follow it, or null when one has none. */
export function resolvedWeek(
  offices: Practice["offices"],
  hours: readonly AskedDay[],
): readonly WeekDay[] | null {
  const week = hours.map(({ locationId, followsOffice = false, ...asked }): WeekDay | null => {
    const day = { ...asked, followsOffice };
    if (!followsOffice) return { ...day, officeId: locationId };
    const office = offices.find(({ id }) => id === locationId);
    const own = office === undefined ? undefined : officeDay(office, day.weekday);
    if (own === undefined) return null;
    const { openMinute, closeMinute } = own;
    return { ...day, openMinute, closeMinute, officeId: locationId };
  });
  const whole = week.filter((day) => day !== null);
  return whole.length === week.length ? whole : null;
}

/** Why a week cannot be worked at these offices, or null when it can. */
export function weekRefusal(
  offices: Practice["offices"],
  week: readonly WeekDay[],
): "location_unavailable" | "outside_office_hours" | null {
  const places = week.map((day) => ({
    day,
    office: offices.find(({ id }) => id === day.officeId),
  }));
  if (places.some(({ office }) => office?.active !== true)) return "location_unavailable";
  return places.every(({ day, office }) => office !== undefined && officeAllows(office, day))
    ? null
    : "outside_office_hours";
}

const startingOn = (week: readonly WeekDay[], date: string): readonly HoursRow[] =>
  week.map((day) => ({ ...day, id: randomUUID(), validFrom: date, validTo: null }));

/** Ends windows the day before a date; those that would only begin then or later are gone. */
export function endedBefore(rows: readonly HoursRow[], date: string): readonly HoursRow[] {
  const last = addDays(date, -1);
  return rows
    .filter((row) => row.validFrom < date)
    .map((row) => (row.validTo === null || row.validTo > last ? { ...row, validTo: last } : row));
}

/** A provider's windows once a week holds from a date on. */
export function withWeekFrom(
  rows: readonly HoursRow[],
  week: readonly WeekDay[],
  date: string,
): readonly HoursRow[] {
  const last = addDays(date, -1);
  const ended = endedBefore(rows, date);
  const continued = ended.filter((row) => row.validTo === last);
  // The same week again carries on the one before it instead of starting anew.
  if (continued.length > 0 && sameWeek(continued, week)) {
    return ended.map((row) => (row.validTo === last ? { ...row, validTo: null } : row));
  }
  return [...ended, ...startingOn(week, date)];
}

/** The windows of an office that still count: those that hold today or later. */
export const currentAt = (officeId: string, today: string) => (row: HoursRow) =>
  row.officeId === officeId && (row.validTo === null || row.validTo >= today);

/**
 * A provider's windows once an office has new hours. A window on office hours takes the new day, a
 * window of its own keeps its times inside it, and one on a day the office no longer opens goes.
 */
export function fittedTo(
  rows: readonly HoursRow[],
  { officeId, days, today }: { officeId: string; days: readonly OfficeDay[]; today: string },
): { readonly rows: readonly HoursRow[]; readonly weekdays: readonly number[] } {
  const isCurrent = currentAt(officeId, today);
  const weekdays = new Set<number>();
  const fitted = rows.flatMap((row) => {
    if (!isCurrent(row)) return [row];
    const day = days.find(({ weekday }) => weekday === row.weekday);
    const next =
      day === undefined || row.followsOffice
        ? day
        : {
            openMinute: Math.max(row.openMinute, day.openMinute),
            closeMinute: Math.min(row.closeMinute, day.closeMinute),
          };
    const stays = next !== undefined && next.closeMinute > next.openMinute;
    if (stays && next.openMinute === row.openMinute && next.closeMinute === row.closeMinute) {
      return [row];
    }
    weekdays.add(row.weekday);
    const past = endedBefore([row], today);
    if (!stays) return past;
    const { openMinute, closeMinute } = next;
    const moved = { ...row, openMinute, closeMinute };
    // A window that began before today keeps its past and goes on from today with the new times.
    return past.length === 0
      ? [moved]
      : [...past, { ...moved, id: randomUUID(), validFrom: today }];
  });
  return { rows: fitted, weekdays: [...weekdays].toSorted((a, b) => a - b) };
}
