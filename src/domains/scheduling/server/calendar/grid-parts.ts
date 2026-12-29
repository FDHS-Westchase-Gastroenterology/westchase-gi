import "server-only";

import { fromTask } from "@/domains/requests/server/request-task";
import type {
  DaySchedule,
  GridVisitType,
  WeekAppointment,
  WeekDay,
} from "@/domains/scheduling/contract/grid-contracts";
import { openTimes } from "@/domains/scheduling/server/discovery";
import type { OpenTimesQuery } from "@/domains/scheduling/server/discovery";
import { visitAt, workingAt } from "@/domains/scheduling/server/hours-rules";
import { inTurn } from "@/domains/scheduling/server/openings";
import type { Opening } from "@/domains/scheduling/server/openings";
import {
  closedDates,
  hoursOf,
  inOrder,
  known,
  listNameOf,
  referenceType,
} from "@/domains/scheduling/server/practice";
import type { Calendar, Practice } from "@/domains/scheduling/server/practice";
import type { Office } from "@/domains/scheduling/server/records/office-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import { toTime } from "@/domains/scheduling/server/records/scheduling-parameters";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import type { VisitType } from "@/domains/scheduling/server/records/visit-type-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import { overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import { dayEnd, dayStart, isoAt, wallTime } from "@/platform/time/practice-clock";

/* The pieces the day, the week and the month are made of, plus opening discovery. */

/** The dates a view covers, both included. */
export interface Dates {
  readonly first: string;
  readonly last: string;
}

/** A provider's openings, each for the shortest type they see. */
export interface Openings {
  readonly type: VisitType;
  readonly openings: readonly Opening[];
}

/** The practice's date an instant falls on. */
export const dateOf = (instant: number) => wallTime(instant).date;
/** What the practice's clock shows, as HH:MM. */
export const clock = (instant: number) => toTime(wallTime(instant).minute).slice(0, 5);

export const visitDate = ({ startsAt }: Pick<Visit, "startsAt">) => dateOf(Date.parse(startsAt));

export const wasSeen = ({ status }: Pick<Visit, "status">) =>
  status === "checked_in" || status === "completed";

export const summaryOf = (type: VisitType): DaySchedule["referenceType"] => ({
  id: type.id,
  name: type.name,
  durationMinutes: type.durationMinutes,
  version: String(type.version),
});

interface Worked extends Span {
  readonly officeId: string;
}

/** Whether a provider has any time at an office on some dates, open or not. */
export function isAt(
  provider: Provider,
  { id: officeId }: Pick<Office, "id">,
  calendar: Calendar,
  { first, last }: Dates,
): boolean {
  const span = { from: dayStart(first), until: dayEnd(last) };
  return (
    provider.hours.some(
      (row) =>
        row.officeId === officeId &&
        row.validFrom <= last &&
        (row.validTo === null || row.validTo >= first),
    ) ||
    hoursOf(provider, calendar).exceptions.some(
      (exception) =>
        exception.kind === "available" &&
        exception.officeId === officeId &&
        overlaps(exception, span),
    )
  );
}

/** What one provider's open times at one office depend on. */
export const queryFor = (
  { provider, office, type }: Pick<OpenTimesQuery, "office" | "provider" | "type">,
  calendar: Calendar,
  { first, last }: Dates,
): OpenTimesQuery => ({
  provider,
  office,
  type,
  hours: hoursOf(provider, calendar),
  closed: closedDates(calendar, office.id),
  visits: calendar.visits.filter(({ providerId }) => providerId === provider.id),
  first,
  last,
});

/**
 * How much more each provider could take on some dates: openings that could all be booked, one
 * after another, whichever office they are at.
 */
export async function readOpenings(
  reader: FhirReader,
  practice: Practice,
  calendar: Calendar,
  {
    providers,
    dates,
    now,
  }: { readonly providers: readonly Provider[]; readonly dates: Dates; readonly now: number },
): Promise<ReadonlyMap<string, Openings>> {
  const { bookingInterval } = practice.configuration;
  const asked = providers
    .filter(({ active, bookable }) => active && bookable)
    .flatMap((provider) => {
      const type = referenceType(practice.types.filter(({ id }) => provider.typeIds.includes(id)));
      return type === null ? [] : [{ provider, type }];
    });
  const queries = asked.flatMap(({ provider, type }) =>
    practice.offices
      .filter((office) => office.active && isAt(provider, office, calendar, dates))
      .map((office) => queryFor({ provider, office, type }, calendar, dates)),
  );
  const starts = await openTimes(reader, queries, { step: bookingInterval, bookingInterval, now });
  return new Map(
    asked.map(({ provider, type }) => {
      const open = queries.flatMap((query, index) =>
        query.provider.id === provider.id
          ? starts[index].map((startsAt) => ({ officeId: query.office.id, startsAt }))
          : [],
      );
      return [provider.id, { type, openings: inTurn(open, type, bookingInterval) }];
    }),
  );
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

/** Active visit types in booking order, with timing and version for local open-time checks. */
export const activeTypesOf = ({ types }: Practice): readonly GridVisitType[] =>
  inOrder(types.filter(({ active, archived }) => active && !archived)).map((type) => ({
    ...summaryOf(type),
    bufferBeforeMinutes: type.bufferBeforeMinutes,
    bufferAfterMinutes: type.bufferAfterMinutes,
  }));

/** Current request versions for visits whose workflow is request-managed (zero calls when none). */
export async function readRequestVersions(
  reader: FhirReader,
  visits: readonly Visit[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [
    ...new Set(
      visits.flatMap(({ requestManaged, requestId }) =>
        requestManaged && requestId !== null ? [requestId] : [],
      ),
    ),
  ];
  if (ids.length === 0) return new Map();
  const tasks = await reader.many("Task", ids);
  return new Map(tasks.map((task) => [task.id, String(fromTask(task).version)]));
}

/** A visit as a block on the grid. */
export function blockOf(
  visit: Visit,
  { types }: Practice,
  names: ReadonlyMap<string, string>,
  requestVersions: ReadonlyMap<string, string>,
): WeekAppointment {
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
    typeId: visit.typeId,
    locationId: visit.officeId,
    bufferBeforeMinutes: visit.bufferBeforeMinutes,
    bufferAfterMinutes: visit.bufferAfterMinutes,
    requestVersion:
      visit.requestManaged && visit.requestId !== null
        ? (requestVersions.get(visit.requestId) ?? null)
        : null,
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
          endsAt: isoAt(visitAt(startsAt, found.type).until),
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
