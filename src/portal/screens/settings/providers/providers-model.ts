import type { SettingsLocation } from "@/domains/scheduling/contract/settings-contracts";
import { WEEK_ORDER, clockRange, placeName, weekRank } from "@/domains/scheduling/hours";
import type { MinuteSpan } from "@/domains/scheduling/hours";
import { addDays } from "@/platform/time/week-calendar";
import { hoursOn } from "@/portal/screens/settings/shared/settings-model";
import type { WeeklyWindow } from "@/portal/screens/settings/shared/settings-model";

/* Providers in Settings (issue #352, Figma St1): weekly-hours windows,
   planned changes, and the Edit hours draft helpers. */

export interface WeekWindow {
  readonly locationId: string;
  readonly weekday: number;
  readonly openMinute: number;
  readonly closeMinute: number;
  readonly followsOffice: boolean;
}

function ordered(week: readonly WeekWindow[]): WeekWindow[] {
  return week.toSorted(
    (a, b) => weekRank(a.weekday) - weekRank(b.weekday) || a.openMinute - b.openMinute,
  );
}

function windowOf({
  locationId,
  weekday,
  openMinute,
  closeMinute,
  followsOffice,
}: Readonly<WeekWindow>): WeekWindow {
  return { locationId, weekday, openMinute, closeMinute, followsOffice };
}

/** The week in force on `date`: the rows valid that day, ordered by day and time. */
export function weekOn(hours: readonly WeeklyWindow[], date: string): WeekWindow[] {
  return hoursOn(hours, date).map(windowOf);
}

function weekKey(week: readonly WeekWindow[]): string {
  return ordered(week)
    .map(
      (w) =>
        `${w.locationId}/${String(w.weekday)}/${String(w.openMinute)}-${String(w.closeMinute)}/${String(w.followsOffice)}`,
    )
    .join(",");
}

export function sameWeek(a: readonly WeekWindow[], b: readonly WeekWindow[]): boolean {
  return weekKey(a) === weekKey(b);
}

/** The days after today the provider's week changes on, each with the week from that day. */
export function plannedWeeks(
  hours: readonly WeeklyWindow[],
  today: string,
): { readonly from: string; readonly week: WeekWindow[] }[] {
  const starts = new Set<string>();
  for (const row of hours) {
    if (row.validFrom > today) starts.add(row.validFrom);
    if (row.validTo !== null && row.validTo >= today) starts.add(addDays(row.validTo, 1));
  }
  const planned: { from: string; week: WeekWindow[] }[] = [];
  let before = weekOn(hours, today);
  for (const from of [...starts].toSorted()) {
    const week = weekOn(hours, from);
    if (!sameWeek(week, before)) planned.push({ from, week });
    before = week;
  }
  return planned;
}

/** The windows of one weekday, earliest first. */
export function dayWindows(week: readonly WeekWindow[], weekday: number): WeekWindow[] {
  return ordered(week.filter((window) => window.weekday === weekday));
}

/** The office's hours on `weekday`, or null when closed. No hours on record bounds nothing. */
export function officeDay(
  location: Readonly<Pick<SettingsLocation, "hours">> | undefined,
  weekday: number,
): MinuteSpan | null {
  if (location === undefined) return null;
  if (location.hours.length === 0) return { open: 0, close: 24 * 60 };
  const day = location.hours.find((row) => row.weekday === weekday);
  return day === undefined ? null : { open: day.openMinute, close: day.closeMinute };
}

function officeFor(
  week: readonly WeekWindow[],
  weekday: number,
  locations: readonly SettingsLocation[],
): SettingsLocation | null {
  const open = locations.filter((location) => officeDay(location, weekday) !== null);
  const worked = (location: Readonly<SettingsLocation>) =>
    week.filter((window) => window.locationId === location.id).length;
  return open.toSorted((a, b) => worked(b) - worked(a)).at(0) ?? null;
}

/** A new provider's week: Monday to Friday at the office, for the hours it is open each day. */
export function officeWeek(location: Readonly<SettingsLocation> | undefined): WeekWindow[] {
  if (location === undefined) return [];
  return [1, 2, 3, 4, 5].flatMap((weekday) => {
    const office = officeDay(location, weekday);
    return office === null
      ? []
      : [
          {
            locationId: location.id,
            weekday,
            openMinute: office.open,
            closeMinute: office.close,
            followsOffice: true,
          },
        ];
  });
}

/* ---- The Edit hours sheet's draft ---- */

export type WeekDraft = ReadonlyMap<number, readonly WeekWindow[]>;

export function draftOf(week: readonly WeekWindow[]): WeekDraft {
  return new Map(WEEK_ORDER.map((weekday) => [weekday, dayWindows(week, weekday)]));
}

export function weekOfDraft(draft: WeekDraft): WeekWindow[] {
  return WEEK_ORDER.flatMap((weekday) => draft.get(weekday) ?? []);
}

export function hasOfficeDay(location: Readonly<SettingsLocation> | undefined, weekday: number) {
  return location?.hours.some((row) => row.weekday === weekday) === true;
}

export function startDay(
  draft: WeekDraft,
  weekday: number,
  locations: readonly SettingsLocation[],
): readonly WeekWindow[] {
  const office = officeFor(weekOfDraft(draft), weekday, locations);
  const hours = officeDay(office ?? undefined, weekday);
  return office === null || hours === null
    ? []
    : [
        {
          locationId: office.id,
          weekday,
          openMinute: hours.open,
          closeMinute: hours.close,
          followsOffice: hasOfficeDay(office, weekday),
        },
      ];
}

export function moveBlock(block: Readonly<WeekWindow>, to: Readonly<SettingsLocation>): WeekWindow {
  const now = officeDay(to, block.weekday) ?? { open: block.openMinute, close: block.closeMinute };
  const moved = { ...block, locationId: to.id, openMinute: now.open, closeMinute: now.close };
  if (block.followsOffice) return { ...moved, followsOffice: hasOfficeDay(to, block.weekday) };
  const openMinute = Math.max(block.openMinute, now.open);
  const closeMinute = Math.min(block.closeMinute, now.close);
  return closeMinute > openMinute ? { ...moved, openMinute, closeMinute } : moved;
}

export function officeBlock(
  block: Readonly<WeekWindow>,
  locations: readonly SettingsLocation[],
): WeekWindow {
  const location = locations.find((each) => each.id === block.locationId);
  const office = officeDay(location, block.weekday);
  return {
    ...block,
    openMinute: office?.open ?? block.openMinute,
    closeMinute: office?.close ?? block.closeMinute,
    followsOffice: true,
  };
}

export function laterBlock(
  blocks: readonly WeekWindow[],
  locations: readonly SettingsLocation[],
): WeekWindow | null {
  const last = blocks.at(-1);
  if (last === undefined) return null;
  const office = officeDay(
    locations.find((location) => location.id === last.locationId),
    last.weekday,
  );
  if (office === null) return null;
  const openMinute = last.closeMinute + 60;
  return office.close - openMinute >= 15
    ? { ...last, openMinute, closeMinute: office.close, followsOffice: false }
    : null;
}

export function dayProblem(
  blocks: readonly WeekWindow[],
  locations: readonly SettingsLocation[],
): string | null {
  const byId = new Map(locations.map((location) => [location.id, location]));
  for (const [index, block] of blocks.entries()) {
    const location = byId.get(block.locationId);
    const office = officeDay(location, block.weekday);
    if (office === null)
      return `${location === undefined ? "That office" : placeName(location)} is closed that day.`;
    if (block.closeMinute <= block.openMinute) return "Each block ends after it starts.";
    if (block.openMinute < office.open || block.closeMinute > office.close)
      return `${location === undefined ? "The office" : placeName(location)} is open ${clockRange(office.open, office.close)}.`;
    const before = index === 0 ? undefined : blocks.at(index - 1);
    if (before !== undefined && block.openMinute <= before.closeMinute)
      return "Leave a gap between blocks, or join them into one.";
  }
  return null;
}
