import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";
import type {
  DayHours,
  DayHoursBooking,
  DayHoursConflict,
  DayHoursLocation,
  DayHoursProvider,
  DayHoursScope,
} from "@/domains/scheduling/contract/day-hours-contracts";
import { TIME_OFF_REASONS } from "@/domains/scheduling/contract/settings-contracts";
import {
  QUARTER_HOUR,
  clockOf,
  clockRange,
  dayRuns,
  longDay,
  placeName,
  reasonLabel,
  settingsFailureMessage,
  shortName,
} from "@/domains/scheduling/hours";
import type { MinuteSpan } from "@/domains/scheduling/hours";
import { endMinute, practiceMinute, shortDate } from "@/platform/time/week-calendar";
import { failureMessage } from "@/portal/screens/schedule/appointments/week-card-model";

/* The Day view's Hours sheet (issue #353): window arithmetic and wording.
   Minutes count from practice midnight; on today, the quarter hour now falls
   in locks everything before it in either scope. */

export interface HoursWindow {
  readonly locationId: string;
  readonly openMinute: number;
  readonly closeMinute: number;
}

export type RowCheck =
  | { readonly state: "checking" }
  | { readonly state: "ok"; readonly openCount: number }
  | { readonly state: "conflict"; readonly conflicts: readonly DayHoursConflict[] }
  | { readonly state: "refused"; readonly message: string };

const DAY_MINUTES = 24 * 60;

/* ---- The ruler ---- */

export function sheetSpan(locations: readonly DayHoursLocation[]): MinuteSpan {
  const opens = locations.flatMap((place) => (place.openMinute === null ? [] : [place.openMinute]));
  const closes = locations.flatMap((place) =>
    place.closeMinute === null ? [] : [place.closeMinute],
  );
  const earliest = Math.min(8 * 60, ...opens);
  const latest = Math.max(18 * 60, ...closes);
  return {
    open: Math.max(0, Math.floor(earliest / 60) * 60 - 60),
    close: Math.min(DAY_MINUTES, Math.ceil(latest / 60) * 60),
  };
}

export function officeHours(place: Readonly<DayHoursLocation> | undefined): MinuteSpan | null {
  if (
    place === undefined ||
    place.closed ||
    place.openMinute === null ||
    place.closeMinute === null
  )
    return null;
  return { open: place.openMinute, close: place.closeMinute };
}

export function nowMinute(hours: Readonly<DayHours>): number | null {
  return hours.date === hours.today ? practiceMinute(hours.observedAt) : null;
}

export function lockMinute(hours: Readonly<DayHours>): number | null {
  const now = nowMinute(hours);
  return now === null ? null : Math.floor(now / QUARTER_HOUR) * QUARTER_HOUR;
}

/* ---- Windows ---- */

function windowsOf(windows: readonly HoursWindow[]): HoursWindow[] {
  return windows
    .map(({ locationId, openMinute, closeMinute }) => ({ locationId, openMinute, closeMinute }))
    .toSorted((a, b) => a.openMinute - b.openMinute);
}

export function sameWindows(a: readonly HoursWindow[], b: readonly HoursWindow[]): boolean {
  const left = windowsOf(a);
  const right = windowsOf(b);
  return (
    left.length === right.length &&
    left.every((window, at) => {
      const other = right.at(at);
      return (
        other !== undefined &&
        other.locationId === window.locationId &&
        other.openMinute === window.openMinute &&
        other.closeMinute === window.closeMinute
      );
    })
  );
}

export function baselineOf(
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
): HoursWindow[] {
  return windowsOf(scope === "date" ? provider.windows : provider.weekly);
}

function joinTouching(windows: readonly HoursWindow[]): HoursWindow[] {
  const joined: HoursWindow[] = [];
  for (const window of windowsOf(windows)) {
    const last = joined.at(-1);
    if (
      last !== undefined &&
      last.locationId === window.locationId &&
      last.closeMinute >= window.openMinute
    )
      joined[joined.length - 1] = {
        ...last,
        closeMinute: Math.max(last.closeMinute, window.closeMinute),
      };
    else joined.push(window);
  }
  return joined;
}

function before(windows: readonly HoursWindow[], lock: number): HoursWindow[] {
  return windows.flatMap((window) =>
    window.openMinute < lock
      ? [{ ...window, closeMinute: Math.min(window.closeMinute, lock) }]
      : [],
  );
}

function after(windows: readonly HoursWindow[], lock: number): HoursWindow[] {
  return windows.flatMap((window) =>
    window.closeMinute > lock ? [{ ...window, openMinute: Math.max(window.openMinute, lock) }] : [],
  );
}

export function keepPast(
  next: readonly HoursWindow[],
  day: readonly HoursWindow[],
  lock: number | null,
): HoursWindow[] {
  if (lock === null) return windowsOf(next);
  return joinTouching([...before(day, lock), ...after(next, lock)]);
}

export function worksAhead(windows: readonly HoursWindow[], lock: number | null): boolean {
  return windows.some((window) => lock === null || window.closeMinute > lock);
}

function clampTo(window: Readonly<HoursWindow>, office: Readonly<MinuteSpan>): HoursWindow | null {
  const openMinute = Math.max(window.openMinute, office.open);
  const closeMinute = Math.min(window.closeMinute, office.close);
  return closeMinute - openMinute >= QUARTER_HOUR ? { ...window, openMinute, closeMinute } : null;
}

function locationOf(locations: readonly DayHoursLocation[], id: string | null | undefined) {
  return locations.find((place) => place.id === id);
}

export function homeOf(
  provider: Readonly<DayHoursProvider>,
  locations: readonly DayHoursLocation[],
): string | null {
  return (
    provider.windows.at(0)?.locationId ??
    provider.weekly.at(0)?.locationId ??
    provider.homeLocationId ??
    locations.at(0)?.id ??
    null
  );
}

function officeDay(
  locations: readonly DayHoursLocation[],
  locationId: string | null,
  lock: number | null,
): HoursWindow[] {
  const office = officeHours(locationOf(locations, locationId));
  if (office === null || locationId === null) return [];
  return after([{ locationId, openMinute: office.open, closeMinute: office.close }], lock ?? 0);
}

export function switchedOn(
  provider: Readonly<DayHoursProvider>,
  locations: readonly DayHoursLocation[],
  lock: number | null,
): HoursWindow[] {
  const weekly = windowsOf(provider.weekly).flatMap((window) => {
    const office = officeHours(locationOf(locations, window.locationId));
    const clamped = office === null ? null : clampTo(window, office);
    return clamped === null ? [] : [clamped];
  });
  const ahead = lock === null ? weekly : after(weekly, lock);
  if (ahead.length > 0) return keepPast(ahead, provider.windows, lock);
  for (const place of [homeOf(provider, locations), ...locations.map((p) => p.id)]) {
    const day = officeDay(locations, place, lock);
    if (day.length > 0) return keepPast(day, provider.windows, lock);
  }
  return keepPast([], provider.windows, lock);
}

export function movedTo(
  windows: readonly HoursWindow[],
  locationId: string,
  provider: Readonly<DayHoursProvider>,
  locations: readonly DayHoursLocation[],
  lock: number | null,
): HoursWindow[] {
  const office = officeHours(locationOf(locations, locationId));
  if (office === null) return windowsOf(windows);
  const ahead = lock === null ? windows : after(windows, lock);
  const moved = ahead.flatMap((window) => {
    const clamped = clampTo({ ...window, locationId }, office);
    return clamped === null ? [] : [clamped];
  });
  return keepPast(
    moved.length > 0 ? moved : officeDay(locations, locationId, lock),
    provider.windows,
    lock,
  );
}

export function windowRange(
  windows: readonly HoursWindow[],
  index: number,
  locations: readonly DayHoursLocation[],
  lock: number | null,
): MinuteSpan {
  const window = windows.at(index);
  const office = officeHours(locationOf(locations, window?.locationId)) ?? {
    open: 0,
    close: DAY_MINUTES,
  };
  const open = Math.max(
    office.open,
    (index > 0 ? windows.at(index - 1)?.closeMinute : undefined) ?? 0,
  );
  const close = Math.min(office.close, windows.at(index + 1)?.openMinute ?? DAY_MINUTES);
  const started = lock !== null && window !== undefined && window.openMinute < lock;
  return {
    open: started ? window.openMinute : Math.max(open, lock ?? 0),
    close: Math.max(close, window?.closeMinute ?? close),
  };
}

/* ---- Bookings ---- */

function holds(windows: readonly HoursWindow[], booking: Readonly<DayHoursBooking>) {
  const start = practiceMinute(booking.startsAt);
  const end = endMinute(booking.endsAt);
  return windows.some(
    (window) =>
      window.locationId === booking.locationId &&
      window.openMinute <= start &&
      window.closeMinute >= end,
  );
}

export function strandedIds(
  provider: Readonly<DayHoursProvider>,
  draft: readonly HoursWindow[],
): ReadonlySet<string> {
  const stranded = new Set<string>();
  for (const booking of provider.bookings)
    if (
      booking.status !== "completed" &&
      holds(provider.windows, booking) &&
      !holds(draft, booking)
    )
      stranded.add(booking.id);
  return stranded;
}

/* ---- Words ---- */

/** "8 AM – 12 PM, 1 – 3 PM". */
export function hoursWords(windows: readonly HoursWindow[]): string {
  return windowsOf(windows)
    .map((window) => clockRange(window.openMinute, window.closeMinute).replaceAll(":00", ""))
    .join(", ");
}

export function usualLine(provider: Readonly<DayHoursProvider>): string {
  return provider.usualWeekdays.length === 0
    ? "No weekly hours"
    : `Usually ${dayRuns(provider.usualWeekdays)}`;
}

type TimeOffEntry = DayHoursProvider["timeOff"][number];

export function rowAway(
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
  span: Readonly<MinuteSpan>,
): TimeOffEntry | undefined {
  if (scope !== "date") return undefined;
  return provider.timeOff.find(
    (entry) => entry.startMinute <= span.open && entry.endMinute >= span.close,
  );
}

export function timeOffLine(entry: Readonly<TimeOffEntry>): string {
  const label = TIME_OFF_REASONS.find((reason) => reason === entry.reason);
  const name = label === undefined ? "Time off" : reasonLabel(label);
  return entry.startMinute <= 0 && entry.endMinute >= DAY_MINUTES
    ? `${name} · all day`
    : `${name} · ${clockRange(entry.startMinute, entry.endMinute)}`;
}

export function offText(scope: DayHoursScope, weekday: number): string {
  return scope === "date" ? "Not working this day" : `Not working ${longDay(weekday)}s`;
}

export function monthDay(date: string): string {
  return shortDate(date).split(", ").at(-1) ?? date;
}

export function saveLabel(scope: DayHoursScope, hours: Readonly<DayHours>): string {
  return scope === "date"
    ? `Save for ${monthDay(hours.date)}`
    : `Save for ${longDay(hours.weekday)}s`;
}

export function scopeLine(
  scope: DayHoursScope,
  hours: Readonly<DayHours>,
): { readonly lead: string; readonly rest: string } {
  const day = longDay(hours.weekday);
  return scope === "date"
    ? { lead: "", rest: `${shortDate(hours.date)} only. Other ${day}s keep their weekly hours.` }
    : {
        lead: `Every ${day} from ${monthDay(hours.date)} on.`,
        rest: " This becomes the weekly pattern in Settings. Days already given their own hours keep them.",
      };
}

function openTimes(count: number): string {
  return count === 1 ? "1 open time" : `${String(count)} open times`;
}

export function closedLine(hours: Readonly<DayHours>, lock: number | null): string | null {
  const open = hours.locations.flatMap((place) => {
    const office = officeHours(place);
    return office === null ? [] : [office];
  });
  if (open.length === 0) return `The offices are closed ${longDay(hours.weekday)}s.`;
  if (lock !== null && open.every((office) => office.close - QUARTER_HOUR < lock))
    return "The offices have closed for today.";
  return null;
}

export function addedLine(
  name: string,
  scope: DayHoursScope,
  hours: Readonly<DayHours>,
  openCount: number,
): string {
  if (scope === "weekday_from")
    return `${name} is added every ${longDay(hours.weekday)} from ${monthDay(hours.date)}, with ${openTimes(openCount)} that day.`;
  const when = hours.date === hours.today ? "the rest of today" : shortDate(hours.date);
  return `${name} is added for ${when}, with ${openTimes(openCount)}.`;
}

export function savedHeadline(scope: DayHoursScope, hours: Readonly<DayHours>): string {
  return scope === "date"
    ? `Hours saved for ${shortDate(hours.date)}`
    : `Hours saved for ${longDay(hours.weekday)}s from ${monthDay(hours.date)}`;
}

export interface SavedChange {
  readonly provider: DayHoursProvider;
  readonly windows: readonly HoursWindow[];
  readonly openCount: number;
}

export function savedDetail(
  changes: readonly SavedChange[],
  scope: DayHoursScope,
  hours: Readonly<DayHours>,
): string {
  const change = changes.at(0);
  if (change === undefined || changes.length > 1)
    return `${String(changes.length)} providers' hours changed`;
  const { provider, windows, openCount } = change;
  if (baselineOf(provider, scope).length === 0) {
    const place = locationOf(hours.locations, windows[0]?.locationId);
    const where = place === undefined ? "" : ` in ${placeName(place)}`;
    return `${provider.name} added${where} · ${openTimes(openCount)}`;
  }
  if (windows.length === 0) return `${provider.name} · ${offText(scope, hours.weekday)}`;
  return `${provider.name} · ${hoursWords(windows)}`;
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? name;
}

type EndMoved = { readonly side: "end" | "start"; readonly minute: number } | "other";

export function keepChoice(
  settled: readonly HoursWindow[],
  draft: readonly HoursWindow[],
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
  weekday: number,
  lock: number | null,
): { readonly button: string; readonly phrase: string } {
  const name = shortName(provider.name);
  if (worksAhead(settled, lock) && !worksAhead(draft, lock))
    return {
      button: `Keep ${name} working`,
      phrase: `keep ${name} working ${scope === "date" ? "this day" : `${longDay(weekday)}s`}`,
    };
  const was = windowsOf(settled);
  const now = windowsOf(draft);
  if (was.length === now.length) {
    const moved = now.flatMap((window, at): EndMoved[] => {
      const old = was.at(at);
      if (old === undefined || old.locationId !== window.locationId) return ["other"];
      const ends: EndMoved[] =
        old.closeMinute === window.closeMinute ? [] : [{ side: "end", minute: old.closeMinute }];
      const starts: EndMoved[] =
        old.openMinute === window.openMinute ? [] : [{ side: "start", minute: old.openMinute }];
      return [...ends, ...starts];
    });
    const only = moved.at(0);
    if (moved.length === 1 && only !== undefined && only !== "other") {
      const clock = clockOf(only.minute);
      return { button: `Keep ${clock}`, phrase: `keep the ${only.side} at ${clock}` };
    }
  }
  return { button: "Keep the hours", phrase: "keep the hours as they were" };
}

/* ---- Failures ---- */

const FAILURE_COPY = new Map<SchedulingFailureCode, string>([
  ["pending", "Those hours may already be saved. Close and open Hours to see."],
  ["unavailable", "The hours couldn't be saved, so nothing changed. Try again."],
  ["stale_version", "Someone just changed these hours. Close and open Hours again."],
  ["hours_in_past", "That part of today has passed, so it can't change."],
  ["outside_office_hours", "Those hours run past the office's hours that day."],
  ["location_closed", "That office is closed that day."],
  ["location_unavailable", "That office isn't taking appointments."],
  ["provider_not_bookable", "This provider no longer takes appointments."],
  ["forbidden", "Only an administrator can change hours."],
  ["invalid_command", "Those hours aren't valid. Check the bars and try again."],
]);

export function hoursFailureMessage(code: SchedulingFailureCode): string {
  return FAILURE_COPY.get(code) ?? failureMessage(code);
}

export function undoFailureMessage(code: SchedulingFailureCode): string {
  return code === "stale_version" ? settingsFailureMessage(code) : hoursFailureMessage(code);
}
