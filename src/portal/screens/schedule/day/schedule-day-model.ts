import type { DayProvider, DaySchedule } from "@/domains/scheduling/contract/grid-contracts";
import {
  addDays,
  dayTitle,
  parseDay,
  practiceTime,
  timeRange,
  weekStartOf,
} from "@/platform/time/week-calendar";
import { dayHref, weekHref } from "@/portal/parts/shell/schedule-links";
import {
  countFor,
  countPhrase,
  listJoin,
  openFitContext,
} from "@/portal/screens/schedule/grid/schedule-week-model";
import type {
  AppointmentCell,
  WeekCount,
  WeekOpenCell,
} from "@/portal/screens/schedule/grid/schedule-week-model";
import {
  gridHours,
  minutesBetween,
  openUntil,
  place,
  shadesFor,
} from "@/portal/screens/schedule/grid/week-hours";
import type { GridHours, WeekSpan } from "@/portal/screens/schedule/grid/week-hours";
import { monthHref } from "@/portal/screens/schedule/month/schedule-model";
import type { ShortcutTargets } from "@/portal/screens/schedule/navigation/schedule-toolbar";

/* The Schedule's day view (issue #351; Figma Ypf9ohpRcGWF5C9T9bSvWW, page
   02, S5), built from one day read so SSR and hydration read the same
   strings. One column per provider working the date, in name order, on the
   week view's practice-local minutes. A block's tone comes from its status;
   only the now line and the Check in window move with the clock. */

type DayAppointment = DayProvider["appointments"][number];
type AppointmentStatus = DayAppointment["status"];

/** How a block is painted: booked (scheduled), here (checked in), done (completed) or missed. */
type DayTone = "booked" | "here" | "done" | "missed";

const TONE = {
  scheduled: "booked",
  checked_in: "here",
  completed: "done",
  no_show: "missed",
} as const satisfies Record<AppointmentStatus, DayTone>;

const TAG = {
  scheduled: null,
  checked_in: "Checked in",
  completed: "Done",
  no_show: "No-show",
} as const satisfies Record<AppointmentStatus, string | null>;

/** Check in is offered from an hour before the visit until it ends. */
const CHECK_IN_LEAD_MS = 3_600_000;

export interface DayAppointmentCell extends AppointmentCell {
  readonly version: string;
  readonly typeId: string;
  readonly locationId: string;
  readonly bufferBeforeMinutes: number;
  readonly bufferAfterMinutes: number;
  readonly requestVersion: string | null;
  readonly providerName: string;
  /** A scheduled visit that has not started can be dragged to another time. */
  readonly movable: boolean;
  readonly tone: DayTone;
  /** The status word on the block: "Checked in", "Done", "No-show", or none. */
  readonly tag: string | null;
  /** "8:00 – 9:00 AM · Follow-up". */
  readonly line: string;
  readonly startsAt: string;
  readonly endsAt: string;
  /** When Check in shows, in epoch milliseconds; null once it cannot. */
  readonly checkIn: { readonly from: number; readonly until: number } | null;
}

interface DayOpenCell extends WeekOpenCell {
  /** "1 hour open". */
  readonly length: string;
}

export type DayCell = DayAppointmentCell | DayOpenCell;

interface DayColumn {
  readonly providerId: string;
  readonly name: string;
  readonly bookable: boolean;
  readonly typeIds: readonly string[];
  /** "Tampa", or "Tampa and Lutz" when the provider works both. */
  readonly place: string;
  readonly count: WeekCount | null;
  readonly shades: readonly WeekSpan[];
  /** Where the provider works when: a drop takes the office of the window it lands in. */
  readonly working: DayProvider["working"];
  readonly label: string;
}

export interface ScheduleDay extends GridHours {
  readonly date: string;
  readonly today: string;
  /** "Wed, September 16". */
  readonly title: string;
  readonly targets: ShortcutTargets;
  readonly columns: readonly DayColumn[];
  /** Sorted by top, then column, so each column reads top to bottom. */
  readonly cells: readonly DayCell[];
  /** "Dr. Alfredo Mendoza is not scheduled today", or null when everyone works. */
  readonly offLine: string | null;
  readonly activeProviderCount: number;
}

/** "30 min open", "1 hour open", "2 hours open", "1 hour 30 min open". */
function openLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (rest > 0 || hours === 0) parts.push(`${rest} min`);
  return `${parts.join(" ")} open`;
}

function statusSentence(status: AppointmentStatus): string {
  const tag = TAG[status];
  return tag === null ? "" : `, ${tag.toLowerCase()}`;
}

function offLineFor(names: readonly string[], isToday: boolean): string | null {
  if (names.length === 0) return null;
  const verb = names.length === 1 ? "is" : "are";
  return `${listJoin(names)} ${verb} not scheduled ${isToday ? "today" : "this day"}`;
}

function sibling(date: string, by: number): string | null {
  const day = parseDay(addDays(date, by));
  return day === null ? null : dayHref(day);
}

export function scheduleDayFor(schedule: Readonly<DaySchedule>): ScheduleDay {
  const { date, today, observedAt } = schedule;
  const isToday = date === today;
  const grid = gridHours(schedule.providers);

  const columns = schedule.providers.map((provider): DayColumn => {
    const places = [...new Set(provider.working.map((range) => range.locationName))];
    const count = countFor([provider]);
    const place = listJoin(places);
    return {
      providerId: provider.id,
      name: provider.name,
      bookable: provider.bookable,
      typeIds: provider.typeIds,
      place,
      count,
      shades: shadesFor(provider, grid),
      working: provider.working,
      label: `${provider.name}${place === "" ? "" : `, ${place}`}${countPhrase(count, ", ")}`,
    };
  });

  const cells: DayCell[] = [];
  schedule.providers.forEach((provider, lane) => {
    for (const appointment of provider.appointments) {
      const from = practiceTime(appointment.startsAt);
      const until = practiceTime(appointment.endsAt);
      const range = timeRange(appointment.startsAt, appointment.endsAt);
      cells.push({
        kind: "appointment",
        id: appointment.id,
        version: appointment.version,
        typeId: appointment.typeId,
        locationId: appointment.locationId,
        bufferBeforeMinutes: appointment.bufferBeforeMinutes,
        bufferAfterMinutes: appointment.bufferAfterMinutes,
        requestVersion: appointment.requestVersion,
        ...place(appointment.startsAt, appointment.endsAt, grid),
        lane,
        providerId: provider.id,
        providerName: provider.name,
        movable:
          appointment.status === "scheduled" &&
          Date.parse(appointment.startsAt) > Date.parse(observedAt),
        tone: TONE[appointment.status],
        tag: TAG[appointment.status],
        name: appointment.patientName,
        type: appointment.appointmentType,
        icon: appointment.appointmentTypeIcon,
        line: `${range} · ${appointment.appointmentType}`,
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
        checkIn:
          appointment.status === "scheduled"
            ? {
                from: Date.parse(appointment.startsAt) - CHECK_IN_LEAD_MS,
                until: Date.parse(appointment.endsAt),
              }
            : null,
        label: `${appointment.patientName}, ${appointment.appointmentType.toLowerCase()}, ${from} to ${until}${statusSentence(appointment.status)}, ${provider.name}`,
      });
    }
    const fitContext = openFitContext(
      schedule.types,
      provider.typeIds,
      provider.working,
      provider.appointments,
    );
    for (const open of provider.open) {
      const time = practiceTime(open.startsAt);
      const until = openUntil(open, provider);
      const length = openLength(minutesBetween(open.startsAt, until));
      cells.push({
        ...open,
        ...place(open.startsAt, until, grid),
        kind: "open",
        key: `${provider.id}:${open.startsAt}`,
        lane,
        providerId: provider.id,
        providerName: provider.name,
        date,
        time,
        fitContext,
        length,
        label: `Open, ${time}, ${length.replace(/ open$/u, "")}, ${provider.name}`,
      });
    }
  });
  cells.sort((a, b) => a.top - b.top || a.lane - b.lane);

  return {
    date,
    today,
    title: dayTitle(date),
    targets: {
      today: dayHref(null),
      next: sibling(date, 1),
      previous: sibling(date, -1),
      day: null,
      week: weekHref(weekStartOf(date), []),
      month: monthHref(date.slice(0, 7)),
    },
    ...grid,
    columns,
    cells,
    offLine: offLineFor(
      schedule.off.map((provider) => provider.name),
      isToday,
    ),
    activeProviderCount: schedule.activeProviderCount,
  };
}
