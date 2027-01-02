import { surnameOf } from "@/platform/text/names";
import { LONG_WEEKDAYS, SHORT_WEEKDAYS } from "@/platform/time/week-calendar";

import type { SchedulingFailureCode } from "./contract/commands";
import type { SettingsLocation, TimeOffReason } from "./contract/settings-contracts";

/* The Settings window's Schedule group (issue #352): the words and times its
   panes share. Minutes count from the practice day's midnight; weekdays are
   0 (Sunday) to 6, listed Monday first the way the practice's week reads. */

/* ---- Failures ---- */

const FAILURE_COPY = new Map<SchedulingFailureCode, string>([
  ["pending", "That may already be saved. The page has the latest; check it first."],
  ["unavailable", "Settings couldn't be reached, so nothing changed. Try again."],
  ["stale_version", "Someone else just changed this. The page has the latest; try again."],
  ["schedule_in_use", "Booked appointments are in the way."],
  ["outside_office_hours", "Those hours run past the office's hours for that day."],
  ["type_in_use", "Appointments have used this type, so it can only be turned off."],
  ["already_closed", "The office is already closed those days."],
  ["location_unavailable", "That office is retired."],
  ["last_location", "The practice needs at least one open office."],
  ["not_found", "That was just removed. The page has the latest."],
  ["forbidden", "Only an administrator can change Settings."],
  ["invalid_command", "That change isn't valid. Check the values and try again."],
]);

export function settingsFailureMessage(code: SchedulingFailureCode): string {
  return FAILURE_COPY.get(code) ?? "Settings couldn't save that. Try again.";
}

/* ---- Times ---- */

export const QUARTER_HOUR = 15;

/** "8:00 AM", "12:30 PM". */
export function clockOf(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${String(minute % 60).padStart(2, "0")} ${suffix}`;
}

/** "8:00 AM – 5:00 PM", or "8:00 – 11:30 AM" within one half of the day. */
export function clockRange(open: number, close: number): string {
  const from = clockOf(open);
  const until = clockOf(close);
  return from.slice(-2) === until.slice(-2)
    ? `${from.slice(0, -3)} – ${until}`
    : `${from} – ${until}`;
}

/** The hour ruler's labels, every two hours from `first` to `last` (whole hours, in minutes):
    "8 AM", "10", "Noon", "2 PM", "4", "6 PM". The meridiem shows at the ends and after Noon. */
export function rulerLabels(first: number, last: number): { minute: number; label: string }[] {
  const labels: { minute: number; label: string }[] = [];
  for (let minute = first; minute <= last; minute += 120) {
    const hour = minute / 60;
    const twelve = hour % 12 === 0 ? 12 : hour % 12;
    const ends = minute === first || minute + 120 > last || labels.at(-1)?.label === "Noon";
    const label =
      hour === 12 ? "Noon" : ends ? `${String(twelve)} ${hour < 12 ? "AM" : "PM"}` : String(twelve);
    labels.push({ minute, label });
  }
  return labels;
}

/* ---- Weekdays ---- */

export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** A weekday's place in WEEK_ORDER: Monday 0, Sunday 6. */
export function weekRank(weekday: number): number {
  return (weekday + 6) % 7;
}

export function shortDay(weekday: number): string {
  return SHORT_WEEKDAYS[weekday] ?? "";
}

export function longDay(weekday: number): string {
  return LONG_WEEKDAYS[weekday] ?? "";
}

/** "Mon–Fri", "Mon, Tue, Thu", "Mon–Thu, Sat": runs of three or more read as a span. */
export function dayRuns(weekdays: Iterable<number>): string {
  const set = new Set(weekdays);
  const ordered = WEEK_ORDER.filter((day) => set.has(day));
  const runs: number[][] = [];
  for (const day of ordered) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run !== undefined && last !== undefined && weekRank(last) + 1 === weekRank(day))
      run.push(day);
    else runs.push([day]);
  }
  return runs
    .flatMap((run) =>
      run.length >= 3
        ? [`${shortDay(run[0] ?? 0)}–${shortDay(run.at(-1) ?? 0)}`]
        : run.map((day) => shortDay(day)),
    )
    .join(", ");
}

/** Hours with the days that share them grouped, Monday first: "Mon–Thu · 8:00 AM – 5:00 PM; Fri ·
    8:00 AM – 12:00 PM". */
export function hoursByDays(
  hours: readonly Readonly<{ weekday: number; openMinute: number; closeMinute: number }>[],
  separator: string,
): string {
  const groups = new Map<string, number[]>();
  for (const day of hours.toSorted((a, b) => weekRank(a.weekday) - weekRank(b.weekday))) {
    const range = clockRange(day.openMinute, day.closeMinute);
    groups.set(range, [...(groups.get(range) ?? []), day.weekday]);
  }
  return [...groups].map(([range, days]) => `${dayRuns(days)}${separator}${range}`).join("; ");
}

/* ---- Locations ---- */

/** "Tampa" from "Tampa Office". */
export function placeName(location: Readonly<Pick<SettingsLocation, "name">>): string {
  return location.name.replace(/\s+office$/iu, "");
}

/** How the Appointment types list names a provider: "Dr. Chang" for a doctor, else the
    surname alone ("Ricardo" from "Yanessa Ricardo, APRN"). */
export function shortName(name: string): string {
  const surname = surnameOf(name);
  const words = (name.split(",")[0] ?? name).trim().split(/\s+/u);
  return /^dr\.?$/iu.test(words[0] ?? "") && words.length > 1 ? `Dr. ${surname}` : surname;
}

/* ---- Booking interval ---- */

function intervalLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${String(hours)} ${hours === 1 ? "hour" : "hours"}`);
  if (rest > 0 || hours === 0) parts.push(`${String(rest)} minutes`);
  return parts.join(" ");
}

/** "every hour", "every 45 minutes", "every 1 hour 30 minutes". */
export function intervalEvery(minutes: number): string {
  return minutes === 60 ? "every hour" : `every ${intervalLength(minutes)}`;
}

/** Where openings start on the practice clock: "on the hour", "at :00 and :30",
    "at :00, :15, :30 and :45", or "every 90 minutes from midnight". */
export function clockMarks(minutes: number): string {
  if (minutes === 60) return "on the hour";
  if (60 % minutes !== 0) return `${intervalEvery(minutes)} from midnight`;
  const marks: string[] = [];
  for (let minute = 0; minute < 60; minute += minutes)
    marks.push(`:${String(minute).padStart(2, "0")}`);
  const last = marks.pop() ?? "";
  return `at ${marks.join(", ")} and ${last}`;
}

/* ---- Time off ---- */

const REASON_LABEL = {
  personal: "Personal",
  conference: "Conference",
  holiday: "Holiday",
} as const satisfies Record<TimeOffReason, string>;

export function reasonLabel(reason: TimeOffReason): string {
  return REASON_LABEL[reason];
}

export interface MinuteSpan {
  readonly open: number;
  readonly close: number;
}

const DAY_MINUTES = 24 * 60;

/** Percent of the ruler at `minute`. */
export function rulerAt(span: Readonly<MinuteSpan>, minute: number): number {
  return ((minute - span.open) / (span.close - span.open)) * 100;
}

/** Shared hour ruler bounds covering `[8 AM, 6 PM]` plus any earlier/later windows, with 1 hr lead. */
export function rulerSpan(
  windows: readonly Readonly<{ openMinute: number | null; closeMinute: number | null }>[],
  leadHours = 1,
): MinuteSpan {
  const opens = windows.map((w) => w.openMinute).filter((m) => m !== null);
  const closes = windows.map((w) => w.closeMinute).filter((m) => m !== null);
  return {
    open: Math.max(0, Math.floor(Math.min(8 * 60, ...opens) / 60) * 60 - leadHours * 60),
    close: Math.min(DAY_MINUTES, Math.ceil(Math.max(18 * 60, ...closes) / 60) * 60),
  };
}

/** Left/width percentage style for a bar on a ruler. */
export function rulerBarStyle(span: Readonly<MinuteSpan>, open: number, close: number) {
  const left = rulerAt(span, Math.max(open, span.open));
  const right = rulerAt(span, Math.min(close, span.close));
  return { left: `${String(left)}%`, width: `${String(Math.max(0, right - left))}%` };
}

/** Hour-line background grid spacing for a ruler. */
export function rulerGridStyle(span: Readonly<MinuteSpan>) {
  return { backgroundSize: `${String(6000 / (span.close - span.open))}% 100%` };
}
