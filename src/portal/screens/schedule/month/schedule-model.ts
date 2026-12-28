import { z } from "zod";

import type { MonthSummary, MonthSummaryDay } from "@/domains/scheduling/contract/read-contracts";
import {
  calendarFormat,
  fullDate,
  noon,
  practiceDate,
  practiceTime,
  SHORT_WEEKDAYS,
  weekStartOf,
} from "@/platform/time/week-calendar";
import { dayHref, weekHref } from "@/portal/parts/shell/schedule-links";
import type { ShortcutTargets } from "@/portal/screens/schedule/navigation/schedule-toolbar";

/* The Schedule's month view (Figma Ypf9ohpRcGWF5C9T9bSvWW, section 08,
   S1), built on the server from one month summary so SSR and hydration
   read the same strings. Dates are practice-local YYYY-MM-DD; a weekday
   comes from the date itself in UTC, never from the server's clock. */

const MONTH_PARAM = z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/u);

const monthTitle = calendarFormat({ month: "long", year: "numeric" });

/** Booked share at or above which a day takes the next tint. */
const MID_SHARE = 0.5;
const HIGH_SHARE = 0.75;

/** The four availability steps, emptiest first; the legend reads the same order. */
type ScheduleTone = "low" | "mid" | "high" | "full";

interface PreviewProvider {
  readonly id: string;
  readonly name: string;
  readonly locations: string;
  readonly status: string;
  readonly full: boolean;
  /** The first open times, "9:30 AM · 2:00 PM"; empty for a full provider. */
  readonly times: string;
}

export interface DayPreview {
  readonly heading: string;
  /** The day view of this date. */
  readonly href: string;
  readonly summary: string;
  readonly providers: readonly PreviewProvider[];
}

interface CellBase {
  readonly date: string;
  readonly day: number;
  readonly label: string;
  readonly today: boolean;
}

export type ScheduleCell =
  | { readonly kind: "blank"; readonly key: string }
  | (CellBase & { readonly kind: "closed" })
  | (CellBase & { readonly kind: "past"; readonly text: string })
  | (CellBase & {
      readonly kind: "future";
      readonly tone: ScheduleTone;
      readonly count: string;
      readonly full: boolean;
      readonly preview: DayPreview;
    });

interface ScheduleColumn {
  readonly label: string;
  /** Closed every day this month: the column narrows. */
  readonly narrow: boolean;
}

export interface ScheduleMonth {
  readonly month: string;
  readonly title: string;
  readonly previous: string | null;
  readonly next: string | null;
  readonly targets: ShortcutTargets;
  readonly columns: readonly ScheduleColumn[];
  readonly weeks: readonly (readonly ScheduleCell[])[];
}

function weekdayOf(date: string): number {
  return noon(date).getUTCDay();
}

/** The practice's current month, YYYY-MM. */
export function practiceMonth(now: Readonly<Date>): string {
  return practiceDate(now).slice(0, 7);
}

export function monthHref(month: string): string {
  return `/admin/schedule?month=${month}`;
}

/** A `?month=` value when it names a month the schedule reads, else null. */
export function parseMonth(value: string | readonly string[] | undefined): string | null {
  const parsed = MONTH_PARAM.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function shiftMonth(month: string, by: number): string | null {
  const [year, index] = month.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, index - 1 + by, 1));
  return parseMonth(shifted.toISOString().slice(0, 7));
}

function toneFor(status: "open" | "full", bookedShare: number): ScheduleTone {
  if (status === "full") return "full";
  if (bookedShare >= HIGH_SHARE) return "high";
  if (bookedShare >= MID_SHARE) return "mid";
  return "low";
}

function previewFor(
  day: Extract<MonthSummaryDay, { readonly status: "open" | "full" }>,
  heading: string,
): DayPreview {
  const lead = day.status === "full" ? "Full" : `${day.open} open`;
  return {
    heading,
    href: dayHref(day.date),
    summary: `${lead} · ${day.booked} of ${day.capacity} booked`,
    providers: day.providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      locations: provider.locations.join(", "),
      status: provider.open === 0 ? "Full" : `${provider.open} open`,
      full: provider.open === 0,
      times:
        provider.open === 0
          ? ""
          : provider.firstOpen.map((start) => practiceTime(start)).join(" · "),
    })),
  };
}

function cellFor(day: MonthSummaryDay, today: string): ScheduleCell {
  const heading = fullDate(day.date);
  const isToday = day.date === today;
  const base = {
    date: day.date,
    day: Number(day.date.slice(8)),
    today: isToday,
  };
  const named = isToday ? `${heading}, today` : heading;
  if (day.status === "closed") return { ...base, kind: "closed", label: `${named}: closed` };
  if (day.status === "past") {
    const text = day.seen === 0 ? "No visits" : `${day.seen} seen`;
    return { ...base, kind: "past", text, label: `${named}: ${text.toLowerCase()}` };
  }
  const full = day.status === "full";
  return {
    ...base,
    kind: "future",
    tone: toneFor(day.status, day.bookedShare),
    count: String(day.open),
    full,
    label: `${named}: ${full ? "full" : `${day.open} open`}`,
    preview: previewFor(day, heading),
  };
}

export function scheduleMonthFor(summary: MonthSummary): ScheduleMonth {
  const { month, today } = summary;
  const days = summary.days.toSorted((a, b) => a.date.localeCompare(b.date));
  const columns = SHORT_WEEKDAYS.map((label, weekday) => {
    const ofWeekday = days.filter((day) => weekdayOf(day.date) === weekday);
    return {
      label,
      narrow: ofWeekday.length > 0 && ofWeekday.every((day) => day.status === "closed"),
    };
  });
  const cells: ScheduleCell[] = [];
  const lead = days.length === 0 ? 0 : weekdayOf(days[0].date);
  for (let index = 0; index < lead; index += 1) cells.push({ kind: "blank", key: `lead-${index}` });
  for (const day of days) cells.push(cellFor(day, today));
  for (let index = 0; cells.length % 7 !== 0; index += 1)
    cells.push({ kind: "blank", key: `tail-${index}` });
  const weeks: ScheduleCell[][] = [];
  for (let start = 0; start < cells.length; start += 7) weeks.push(cells.slice(start, start + 7));
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  /* Where D and W go: today in this month, else its first day with hours. */
  const hasToday = days.some((day) => day.date === today);
  const anchor = hasToday ? null : (days.find((day) => day.status !== "closed")?.date ?? null);
  return {
    month,
    title: monthTitle(`${month}-01`),
    previous,
    next,
    targets: {
      today: "/admin/schedule",
      next: next === null ? null : monthHref(next),
      previous: previous === null ? null : monthHref(previous),
      day: dayHref(anchor),
      week: weekHref(anchor === null ? null : weekStartOf(anchor), []),
      month: null,
    },
    columns,
    weeks,
  };
}
