import { z } from "zod";

import type { AppointmentTypeIcon } from "@/domains/scheduling/contract/commands";
import type {
  GridVisitType,
  WeekAppointment,
  WeekDay,
  WeekSchedule,
} from "@/domains/scheduling/contract/grid-contracts";
import type { ReservedVisit, WorkingSpan } from "@/domains/scheduling/placement";
import { initialsOf, surnameOf } from "@/platform/text/names";
import { MINUTE_MS } from "@/platform/time/practice-clock";
import {
  addDays,
  fullDate,
  LONG_WEEKDAYS,
  monthOfWeek,
  practiceTime,
  shiftWeek,
  SHORT_WEEKDAYS,
  timeRange,
  weekRange,
} from "@/platform/time/week-calendar";
import { dayHref, weekHref } from "@/portal/parts/shell/schedule-links";
import { monthHref } from "@/portal/screens/schedule/month/schedule-model";
import type { ShortcutTargets } from "@/portal/screens/schedule/navigation/schedule-toolbar";

import { gridHours, minutesBetween, openUntil, place, shadesFor } from "./week-hours";
import type { GridHours, WeekSpan } from "./week-hours";

/* The Schedule's week view model (issue #345; Figma section 08, W1–W2) and
   URL provider-param parsing. Server-safe and pure. */

const PROVIDER_ID = z.uuid();
const PROVIDERS_PARAM = z.string().catch("");

function parseProviderIds(value: string | readonly string[] | undefined): string[] {
  const ids = new Set<string>();
  for (const part of PROVIDERS_PARAM.parse(value).split(",")) {
    const id = part.trim().toLowerCase();
    if (PROVIDER_ID.safeParse(id).success) ids.add(id);
  }
  return [...ids];
}

/** Which providers the week shows: 2–3 active `providers=`, else active `provider=`, else remembered, else first. */
export function weekProviderIds(
  choice: Readonly<{
    activeIds: readonly string[];
    providers: string | readonly string[] | undefined;
    provider: string | readonly string[] | undefined;
    remembered: string | null;
  }>,
): string[] {
  const active = new Set(choice.activeIds);
  const compared = parseProviderIds(choice.providers).filter((id) => active.has(id));
  if (compared.length >= 2) return compared.slice(0, 3);
  const single = parseProviderIds(choice.provider).find((id) => active.has(id));
  if (single !== undefined) return [single];
  if (choice.remembered !== null && active.has(choice.remembered)) return [choice.remembered];
  return choice.activeIds.slice(0, 1);
}

const SHORT_MINUTES = 30;

type AppointmentStatus = WeekDay["appointments"][number]["status"];

const STATUS_WORD = {
  scheduled: "Scheduled",
  checked_in: "Checked in",
  completed: "Completed",
  no_show: "No-show",
} as const satisfies Record<AppointmentStatus, string>;

type WeekCellState = "past" | "upcoming" | "here";

interface Placed {
  readonly top: number;
  readonly height: number;
  readonly lane: number;
  readonly providerId: string;
  readonly label: string;
}

export interface AppointmentCell extends Placed {
  readonly kind: "appointment";
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly icon: AppointmentTypeIcon;
}

export interface WeekAppointmentCell extends AppointmentCell {
  readonly state: WeekCellState;
  readonly status: string | null;
  readonly short: boolean;
  readonly tooltip: readonly [string, string];
}

type OpenTime = WeekDay["open"][number];

/** Data already on the grid so open-time booking switches types and checks fit with zero RPCs. */
export interface OpenFitContext {
  readonly types: readonly GridVisitType[];
  readonly working: readonly WorkingSpan[];
  readonly otherVisits: readonly Pick<ReservedVisit, "reservedFrom" | "reservedUntil">[];
}

export function openFitContext(
  allTypes: readonly GridVisitType[],
  offeredTypeIds: readonly string[],
  working: readonly Readonly<{ from: string; until: string; locationId: string }>[],
  appointments: readonly WeekAppointment[],
): OpenFitContext {
  const offered = new Set(offeredTypeIds);
  return {
    types: allTypes.filter(({ id }) => offered.has(id)),
    working: working.map(({ from, until, locationId }) => ({
      from: Date.parse(from),
      until: Date.parse(until),
      locationId,
    })),
    otherVisits: appointments.map((visit) => ({
      reservedFrom: Date.parse(visit.startsAt) - visit.bufferBeforeMinutes * MINUTE_MS,
      reservedUntil: Date.parse(visit.endsAt) + visit.bufferAfterMinutes * MINUTE_MS,
    })),
  };
}

export interface WeekOpenCell extends Placed, OpenTime {
  readonly kind: "open";
  readonly key: string;
  readonly date: string;
  readonly time: string;
  readonly providerName: string;
  readonly fitContext: OpenFitContext;
}

export type WeekCell = WeekAppointmentCell | WeekOpenCell;

export interface WeekLane {
  readonly providerId: string;
  readonly name: string;
  readonly surname: string;
  readonly off: boolean;
  readonly offLabel: string;
  readonly shades: readonly WeekSpan[];
}

export interface WeekCount {
  readonly value: string | null;
  readonly word: string;
}

interface ColumnBase {
  readonly date: string;
  readonly weekday: string;
  readonly day: number;
  readonly today: boolean;
  readonly label: string;
}

export type WeekColumn =
  | (ColumnBase & { readonly kind: "strip"; readonly hint: string })
  | (ColumnBase & {
      readonly kind: "day";
      readonly count: WeekCount | null;
      readonly lanes: readonly WeekLane[];
      readonly cells: readonly WeekCell[];
    });

export interface WeekProviderChoice {
  readonly id: string;
  readonly name: string;
  readonly surname: string;
  readonly initials: string;
}

export interface ScheduleWeek extends GridHours {
  readonly weekStart: string;
  readonly compare: boolean;
  readonly providers: readonly WeekProviderChoice[];
  readonly title: string;
  readonly subtitle: string | null;
  readonly triggerLabel: string;
  readonly range: string;
  readonly targets: ShortcutTargets;
  readonly columns: readonly WeekColumn[];
  readonly activeProviderCount: number;
}

export function providerChoice(provider: Readonly<{ id: string; name: string }>) {
  return {
    id: provider.id,
    name: provider.name,
    surname: surnameOf(provider.name),
    initials: initialsOf(provider.name),
  } satisfies WeekProviderChoice;
}

export function listJoin(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function surnamesLine(surnames: readonly string[]): string {
  const shown = surnames.slice(0, 2).join(", ");
  return surnames.length > 2 ? `${shown} +${surnames.length - 2}` : shown;
}

function cellState(
  appointment: Readonly<WeekDay["appointments"][number]>,
  observed: number,
): WeekCellState {
  if (appointment.status === "checked_in") return "here";
  if (appointment.status === "scheduled" && Date.parse(appointment.endsAt) > observed)
    return "upcoming";
  return "past";
}

function statusLine(status: AppointmentStatus): string | null {
  if (status === "checked_in") return "Here";
  if (status === "no_show") return "No-show";
  return null;
}

function statusSentence(status: AppointmentStatus, state: WeekCellState): string {
  if (status === "checked_in") return ", here";
  if (status === "no_show") return ", no-show";
  if (status === "completed") return ", completed";
  return state === "past" ? ", past" : "";
}

export function countFor(
  days: readonly Readonly<Pick<WeekDay, "seen" | "openCount">>[],
): WeekCount | null {
  const seen = days.filter((day) => day.seen !== null);
  if (seen.length > 0) {
    const total = seen.reduce((sum, day) => sum + (day.seen ?? 0), 0);
    return total === 0
      ? { value: null, word: "No visits" }
      : { value: String(total), word: "seen" };
  }
  const open = days.filter((day) => day.openCount !== null);
  if (open.length === 0) return null;
  const total = open.reduce((sum, day) => sum + (day.openCount ?? 0), 0);
  return total === 0 ? { value: null, word: "Full" } : { value: String(total), word: "open" };
}

/** A count as the end of a label: ": 3 open", ": full", or nothing without one. */
export function countPhrase(count: Readonly<WeekCount> | null, lead: string): string {
  if (count === null) return "";
  return count.value === null
    ? `${lead}${count.word.toLowerCase()}`
    : `${lead}${count.value} ${count.word}`;
}

export function scheduleWeekFor(schedule: Readonly<WeekSchedule>): ScheduleWeek {
  const { weekStart, today, observedAt } = schedule;
  const observed = Date.parse(observedAt);
  const compare = schedule.providers.length > 1;
  const providers = schedule.providers.map((provider) => providerChoice(provider));
  const ids = providers.map((provider) => provider.id);
  const grid = gridHours(schedule.providers.flatMap((provider) => provider.days));

  const columns = Array.from({ length: 7 }, (_, index): WeekColumn => {
    const date = addDays(weekStart, index);
    const weekday = SHORT_WEEKDAYS[index];
    const weekdayName = LONG_WEEKDAYS[index];
    const days = schedule.providers.map(
      (provider) => provider.days.find((day) => day.date === date) ?? provider.days[index],
    );
    const base = { date, weekday, day: Number(date.slice(8)), today: date === today };
    const heading = `${fullDate(date)}${base.today ? ", today" : ""}`;
    if (days.every((day) => day.working.length === 0 && day.appointments.length === 0)) {
      return {
        ...base,
        kind: "strip",
        hint: `No hours ${weekdayName}`,
        label: `${heading}: no hours`,
      };
    }

    const lanes = schedule.providers.map((provider, lane): WeekLane => {
      const day = days[lane];
      const off = day.working.length === 0;
      return {
        providerId: provider.id,
        name: provider.name,
        surname: providers[lane].surname,
        off,
        offLabel: `${provider.name} is off ${weekdayName}`,
        shades: off ? [] : shadesFor(day, grid),
      };
    });

    const cells: WeekCell[] = [];
    schedule.providers.forEach((provider, lane) => {
      const day = days[lane];
      const who = compare ? `, ${provider.name}` : "";
      for (const appointment of day.appointments) {
        const state = cellState(appointment, observed);
        const from = practiceTime(appointment.startsAt);
        const until = practiceTime(appointment.endsAt);
        cells.push({
          kind: "appointment",
          id: appointment.id,
          ...place(appointment.startsAt, appointment.endsAt, grid),
          lane,
          providerId: provider.id,
          state,
          name: appointment.patientListName,
          type: appointment.appointmentType,
          icon: appointment.appointmentTypeIcon,
          status: statusLine(appointment.status),
          short: minutesBetween(appointment.startsAt, appointment.endsAt) <= SHORT_MINUTES,
          label: `${appointment.patientName}, ${appointment.appointmentType.toLowerCase()}, ${from} to ${until}${statusSentence(appointment.status, state)}${who}`,
          tooltip: [
            `${appointment.patientName} · ${STATUS_WORD[appointment.status]}`,
            `${timeRange(appointment.startsAt, appointment.endsAt)} · ${appointment.appointmentType}`,
          ],
        });
      }
      const fitContext = openFitContext(
        schedule.types,
        provider.typeIds,
        day.working,
        day.appointments,
      );
      for (const open of day.open) {
        const time = practiceTime(open.startsAt);
        cells.push({
          ...open,
          ...place(open.startsAt, openUntil(open, day), grid),
          kind: "open",
          key: `${provider.id}:${open.startsAt}`,
          lane,
          providerId: provider.id,
          providerName: provider.name,
          date,
          time,
          fitContext,
          label: `Open, ${time}, ${minutesBetween(open.startsAt, open.endsAt)} minutes${who}`,
        });
      }
    });
    cells.sort((a, b) => a.top - b.top || a.lane - b.lane);

    const count = countFor(days);
    const offNote = lanes.reduce(
      (note, lane) => (lane.off ? `${note}. ${lane.offLabel}` : note),
      "",
    );
    return {
      ...base,
      kind: "day",
      count,
      lanes,
      cells,
      label: `${heading}${countPhrase(count, ": ")}${compare ? offNote : ""}`,
    };
  });

  const names = providers.map((provider) => provider.name);
  const shiftHref = (delta: number) => {
    const week = shiftWeek(weekStart, delta);
    return week === null ? null : weekHref(week, ids);
  };
  return {
    weekStart,
    compare,
    providers,
    title: compare ? `${providers.length} providers` : providers[0].name,
    subtitle: compare ? surnamesLine(providers.map((provider) => provider.surname)) : null,
    triggerLabel: compare
      ? `Comparing ${listJoin(names)}, providers, change`
      : `${names[0]} provider, change`,
    range: weekRange(weekStart),
    targets: {
      today: weekHref(null, ids),
      next: shiftHref(1),
      previous: shiftHref(-1),
      /* Today when this week holds it, else the week's first day with hours. */
      day: dayHref(
        columns.some((column) => column.today)
          ? null
          : (columns.find((column) => column.kind === "day")?.date ?? weekStart),
      ),
      week: null,
      month: monthHref(monthOfWeek(weekStart)),
    },
    ...grid,
    columns,
    activeProviderCount: schedule.activeProviderCount,
  };
}
