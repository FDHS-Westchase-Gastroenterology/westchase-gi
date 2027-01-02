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
  rulerSpan,
  settingsFailureMessage,
  shortName,
} from "@/domains/scheduling/hours";
import type { MinuteSpan } from "@/domains/scheduling/hours";
import { endMinute, practiceMinute, shortDate } from "@/platform/time/week-calendar";
import { failureMessage } from "@/portal/screens/schedule/appointments/week-card-model";

/* The Day view's Hours sheet (issue #353): window arithmetic and wording. */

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

export const sheetSpan = (locations: readonly DayHoursLocation[]): MinuteSpan =>
  rulerSpan(locations, 1);

export const officeHours = (place: Readonly<DayHoursLocation> | undefined): MinuteSpan | null =>
  place === undefined || place.closed || place.openMinute === null || place.closeMinute === null
    ? null
    : { open: place.openMinute, close: place.closeMinute };

export const nowMinute = (hours: Readonly<DayHours>): number | null =>
  hours.date === hours.today ? practiceMinute(hours.observedAt) : null;

export const lockMinute = (hours: Readonly<DayHours>): number | null => {
  const now = nowMinute(hours);
  return now === null ? null : Math.floor(now / QUARTER_HOUR) * QUARTER_HOUR;
};

/* ---- Windows ---- */

const windowsOf = (windows: readonly HoursWindow[]): HoursWindow[] =>
  windows
    .map(({ locationId, openMinute, closeMinute }) => ({ locationId, openMinute, closeMinute }))
    .toSorted((a, b) => a.openMinute - b.openMinute);

export function sameWindows(a: readonly HoursWindow[], b: readonly HoursWindow[]): boolean {
  const [left, right] = [windowsOf(a), windowsOf(b)];
  return (
    left.length === right.length &&
    left.every(
      (w, i) =>
        w.locationId === right[i]?.locationId &&
        w.openMinute === right[i]?.openMinute &&
        w.closeMinute === right[i]?.closeMinute,
    )
  );
}

export const baselineOf = (
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
): HoursWindow[] => windowsOf(scope === "date" ? provider.windows : provider.weekly);

function joinTouching(windows: readonly HoursWindow[]): HoursWindow[] {
  const joined: HoursWindow[] = [];
  for (const window of windowsOf(windows)) {
    const last = joined.at(-1);
    if (last?.locationId === window.locationId && last.closeMinute >= window.openMinute) {
      joined[joined.length - 1] = {
        ...last,
        closeMinute: Math.max(last.closeMinute, window.closeMinute),
      };
    } else joined.push(window);
  }
  return joined;
}

const slice = (windows: readonly HoursWindow[], min: number, max: number) =>
  windows.flatMap((w) => {
    const [openMinute, closeMinute] = [Math.max(w.openMinute, min), Math.min(w.closeMinute, max)];
    return closeMinute > openMinute ? [{ ...w, openMinute, closeMinute }] : [];
  });

export const keepPast = (
  next: readonly HoursWindow[],
  day: readonly HoursWindow[],
  lock: number | null,
): HoursWindow[] =>
  lock === null
    ? windowsOf(next)
    : joinTouching([...slice(day, 0, lock), ...slice(next, lock, DAY_MINUTES)]);

export const worksAhead = (windows: readonly HoursWindow[], lock: number | null): boolean =>
  slice(windows, lock ?? 0, DAY_MINUTES).length > 0;

const locationOf = (locations: readonly DayHoursLocation[], id: string | null | undefined) =>
  locations.find((place) => place.id === id);

export const homeOf = (
  provider: Readonly<DayHoursProvider>,
  locations: readonly DayHoursLocation[],
): string | null =>
  provider.windows.at(0)?.locationId ??
  provider.weekly.at(0)?.locationId ??
  provider.homeLocationId ??
  locations.at(0)?.id ??
  null;

function insideOffices(
  windows: readonly HoursWindow[],
  locations: readonly DayHoursLocation[],
): HoursWindow[] {
  return windows.flatMap((window) => {
    const office = officeHours(locationOf(locations, window.locationId));
    if (office === null) return [];
    const openMinute = Math.max(window.openMinute, office.open);
    const closeMinute = Math.min(window.closeMinute, office.close);
    return closeMinute - openMinute >= QUARTER_HOUR ? [{ ...window, openMinute, closeMinute }] : [];
  });
}

function officeDay(
  locations: readonly DayHoursLocation[],
  locationId: string | null,
  lock: number | null,
): HoursWindow[] {
  const office = officeHours(locationOf(locations, locationId));
  return office === null || locationId === null
    ? []
    : slice(
        [{ locationId, openMinute: office.open, closeMinute: office.close }],
        lock ?? 0,
        DAY_MINUTES,
      );
}

/** The hours still ahead that turning a provider on gives: their usual ones, else an office's day. */
export function switchedOn(
  provider: Readonly<DayHoursProvider>,
  locations: readonly DayHoursLocation[],
  lock: number | null,
): HoursWindow[] {
  const usual = slice(insideOffices(windowsOf(provider.weekly), locations), lock ?? 0, DAY_MINUTES);
  const places = [homeOf(provider, locations), ...locations.map((place) => place.id)];
  return (
    [usual, ...places.map((place) => officeDay(locations, place, lock))].find(
      (windows) => windows.length > 0,
    ) ?? []
  );
}

/** Moves only the hours still ahead to another office; callers preserve past intervals via keepPast. */
export function movedTo(
  windows: readonly HoursWindow[],
  locationId: string,
  locations: readonly DayHoursLocation[],
  lock: number | null,
): readonly HoursWindow[] {
  if (officeHours(locationOf(locations, locationId)) === null) return windows;
  const there = slice(windows, lock ?? 0, DAY_MINUTES).map((window) => ({ ...window, locationId }));
  const moved = insideOffices(there, locations);
  return moved.length > 0 ? moved : officeDay(locations, locationId, lock);
}

/** How far a window's ends can go: its office's hours, its neighbours and what has passed. */
export function windowRange(
  windows: readonly HoursWindow[],
  index: number,
  window: Readonly<HoursWindow>,
  locations: readonly DayHoursLocation[],
  span: Readonly<MinuteSpan>,
  lock: number | null,
): MinuteSpan {
  const office = officeHours(locationOf(locations, window.locationId)) ?? span;
  const open = Math.max(office.open, windows[index - 1]?.closeMinute ?? 0, lock ?? 0);
  const close = Math.min(office.close, windows[index + 1]?.openMinute ?? DAY_MINUTES);
  return {
    open: Math.max(span.open, Math.min(open, window.openMinute)),
    close: Math.min(span.close, Math.max(close, window.closeMinute)),
  };
}

/* ---- Bookings ---- */

function holds(windows: readonly HoursWindow[], booking: Readonly<DayHoursBooking>) {
  const [start, end] = [practiceMinute(booking.startsAt), endMinute(booking.endsAt)];
  return windows.some(
    (w) => w.locationId === booking.locationId && w.openMinute <= start && w.closeMinute >= end,
  );
}

export const strandedIds = (
  provider: Readonly<DayHoursProvider>,
  draft: readonly HoursWindow[],
): ReadonlySet<string> =>
  new Set(
    provider.bookings
      .filter((b) => b.status !== "completed" && holds(provider.windows, b) && !holds(draft, b))
      .map((b) => b.id),
  );

/* ---- Words ---- */

export const hoursWords = (windows: readonly HoursWindow[]): string =>
  windowsOf(windows)
    .map((w) => clockRange(w.openMinute, w.closeMinute).replaceAll(":00", ""))
    .join(", ");

export const usualLine = (provider: Readonly<DayHoursProvider>): string =>
  provider.usualWeekdays.length === 0
    ? "No weekly hours"
    : `Usually ${dayRuns(provider.usualWeekdays)}`;

type TimeOffEntry = DayHoursProvider["timeOff"][number];

export const rowAway = (
  provider: Readonly<DayHoursProvider>,
  scope: DayHoursScope,
  span: Readonly<MinuteSpan>,
): TimeOffEntry | undefined =>
  scope === "date"
    ? provider.timeOff.find((e) => e.startMinute <= span.open && e.endMinute >= span.close)
    : undefined;

export function timeOffLine(entry: Readonly<TimeOffEntry>): string {
  const label = TIME_OFF_REASONS.find((reason) => reason === entry.reason);
  const name = label === undefined ? "Time off" : reasonLabel(label);
  return entry.startMinute <= 0 && entry.endMinute >= DAY_MINUTES
    ? `${name} · all day`
    : `${name} · ${clockRange(entry.startMinute, entry.endMinute)}`;
}

export const offText = (scope: DayHoursScope, weekday: number): string =>
  scope === "date" ? "Not working this day" : `Not working ${longDay(weekday)}s`;

export const monthDay = (date: string): string => shortDate(date).split(", ").at(-1) ?? date;

export const saveLabel = (scope: DayHoursScope, hours: Readonly<DayHours>): string =>
  scope === "date" ? `Save for ${monthDay(hours.date)}` : `Save for ${longDay(hours.weekday)}s`;

export function scopeLine(scope: DayHoursScope, hours: Readonly<DayHours>) {
  const day = longDay(hours.weekday);
  return scope === "date"
    ? { lead: "", rest: `${shortDate(hours.date)} only. Other ${day}s keep their weekly hours.` }
    : {
        lead: `Every ${day} from ${monthDay(hours.date)} on.`,
        rest: " This becomes the weekly pattern in Settings. Days already given their own hours keep them.",
      };
}

const openTimes = (count: number) => (count === 1 ? "1 open time" : `${String(count)} open times`);

export function closedLine(hours: Readonly<DayHours>, lock: number | null): string | null {
  const open = hours.locations.map(officeHours).filter((office) => office !== null);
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

export const savedHeadline = (scope: DayHoursScope, hours: Readonly<DayHours>): string =>
  scope === "date"
    ? `Hours saved for ${shortDate(hours.date)}`
    : `Hours saved for ${longDay(hours.weekday)}s from ${monthDay(hours.date)}`;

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
    return `${provider.name} added${place === undefined ? "" : ` in ${placeName(place)}`} · ${openTimes(openCount)}`;
  }
  return windows.length === 0
    ? `${provider.name} · ${offText(scope, hours.weekday)}`
    : `${provider.name} · ${hoursWords(windows)}`;
}

export const firstName = (name: string): string => name.trim().split(/\s+/u)[0] ?? name;

const endsOf = (windows: readonly HoursWindow[]) =>
  windowsOf(windows).flatMap(({ locationId, openMinute, closeMinute }) => [
    { side: "start", locationId, minute: openMinute },
    { side: "end", locationId, minute: closeMinute },
  ]);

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
  const [now, was] = [endsOf(draft), endsOf(settled)];
  if (was.length === now.length) {
    const moved = was.filter(
      (end, at) => end.minute !== now[at]?.minute || end.locationId !== now[at]?.locationId,
    );
    const only = moved.length === 1 ? moved.at(0) : undefined;
    if (only !== undefined) {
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

export const hoursFailureMessage = (code: SchedulingFailureCode): string =>
  FAILURE_COPY.get(code) ?? failureMessage(code);

export const undoFailureMessage = (code: SchedulingFailureCode): string =>
  code === "stale_version" ? settingsFailureMessage(code) : hoursFailureMessage(code);
