import "server-only";

import type { z } from "zod";

import type { schedulingFailureSchema } from "@/domains/scheduling/contract/commands";
import type {
  DayProvider,
  DaySchedule,
  WeekDay,
} from "@/domains/scheduling/contract/grid-contracts";
import { workingAt } from "@/domains/scheduling/server/hours-rules";
import { closedDates, hoursOf, listNameOf } from "@/domains/scheduling/server/practice";
import type { Calendar, Practice } from "@/domains/scheduling/server/practice";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import type { VisitType } from "@/domains/scheduling/server/records/visit-type-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { Span } from "@/platform/time/intervals";
import { isoAt, MINUTE_MS, wallTime } from "@/platform/time/practice-clock";

import type { Openings } from "./openings-read";

/* The pieces the day, the week and the month are made of. */

type Failure = z.output<typeof schedulingFailureSchema>;
export const refused = (code: Failure["code"]): Failure => ({ ok: false, code });

export const PRACTICE_ZONE = "America/New_York";

/** The practice's date an instant falls on. */
export const dateOf = (instant: number) => wallTime(instant).date;
const two = (value: number) => String(value).padStart(2, "0");
/** What the practice's clock shows, as HH:MM. */
export function clock(instant: number): string {
  const { minute } = wallTime(instant);
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

export const visitDate = ({ startsAt }: Pick<Visit, "startsAt">) => dateOf(Date.parse(startsAt));

export const wasSeen = ({ status }: Pick<Visit, "status">) =>
  status === "checked_in" || status === "completed";

const known = <T extends { readonly id: string }>(items: readonly T[], id: string): T => {
  const found = items.find((item) => item.id === id);
  if (found === undefined) throw new MedplumFailure("integrity");
  return found;
};

export const summaryOf = (type: VisitType): DaySchedule["referenceType"] => ({
  id: type.id,
  name: type.name,
  durationMinutes: type.durationMinutes,
  version: String(type.version),
});

export interface Worked extends Span {
  readonly officeId: string;
}

/** When a bookable provider works on a date, office by office. A closed office has no working time,
 * and nor has a provider who cannot be booked. */
export function workedOn(
  provider: Provider,
  { offices }: Practice,
  calendar: Calendar,
  date: string,
): readonly Worked[] {
  if (!provider.active || !provider.bookable) return [];
  const hours = hoursOf(provider, calendar);
  return offices
    .filter(({ id, active }) => active && !closedDates(calendar, id).has(date))
    .flatMap(({ id: officeId }) =>
      workingAt(hours, officeId, date).map((span) => ({ ...span, officeId })),
    )
    .toSorted((a, b) => a.from - b.from);
}

/** A visit as a block on the grid. */
export function blockOf(
  visit: Visit,
  { types }: Practice,
  names: ReadonlyMap<string, string>,
): DayProvider["appointments"][number] {
  const type = known(types, visit.typeId);
  const patientName = names.get(visit.patientId);
  if (patientName === undefined || visit.status === "cancelled") {
    throw new MedplumFailure("integrity");
  }
  return {
    id: visit.id,
    version: String(visit.version),
    startsAt: visit.startsAt,
    endsAt: visit.endsAt,
    status: visit.status,
    appointmentType: type.name,
    appointmentTypeIcon: type.icon,
    patientName,
    patientListName: listNameOf(patientName),
  };
}

/** A provider's openings on a date. */
export const openOn = (
  { offices }: Practice,
  found: Openings | undefined,
  date: string,
): WeekDay["open"] =>
  found === undefined
    ? []
    : found.openings
        .filter(({ startsAt }) => dateOf(startsAt) === date)
        .map(({ startsAt, officeId }) => ({
          startsAt: isoAt(startsAt),
          endsAt: isoAt(startsAt + found.type.durationMinutes * MINUTE_MS),
          locationId: officeId,
          locationName: known(offices, officeId).name,
          type: summaryOf(found.type),
        }));

/** What a day counts: who was seen once it is over, and the room left until then. */
export const countsFor = (
  { date, today }: { readonly date: string; readonly today: string },
  { visits, open }: { readonly visits: readonly Visit[]; readonly open: WeekDay["open"] },
): Pick<WeekDay, "openCount" | "seen"> =>
  date < today
    ? { seen: visits.filter((visit) => wasSeen(visit)).length, openCount: null }
    : { seen: null, openCount: open.length };
