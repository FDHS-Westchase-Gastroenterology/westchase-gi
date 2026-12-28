import "server-only";

import { dateSchema } from "@/domains/scheduling/contract/commands";
import type {
  DayHoursBooking,
  DayHoursLocation,
  DayHoursOutcome,
  DayHoursProvider,
} from "@/domains/scheduling/contract/day-hours-contracts";
import { dayLayer, isValidOn, rowsOn } from "@/domains/scheduling/server/hours-rules";
import type { Hours, HoursRow } from "@/domains/scheduling/server/model";
import {
  closedDates,
  hoursOf,
  inNameOrder,
  inOrder,
  listNameOf,
  readCalendar,
  readPatientNames,
  readPractice,
} from "@/domains/scheduling/server/practice";
import type { Changes } from "@/domains/scheduling/server/practice";
import type { Office } from "@/domains/scheduling/server/records/office-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { overlaps } from "@/platform/time/intervals";
import { DAY_MINUTES, daySpan, wallTime, weekdayOf } from "@/platform/time/practice-clock";
import { practiceDate } from "@/platform/time/week-calendar";

import { isKept } from "./impact";

/* Every bookable provider's hours on one day, for the sheet that changes them. */

function toLocation(office: Office, changes: Changes, date: string): DayHoursLocation {
  const day = office.hours.find(({ weekday }) => weekday === weekdayOf(date));
  return {
    id: office.id,
    name: office.name,
    openMinute: day?.openMinute ?? null,
    closeMinute: day?.closeMinute ?? null,
    // An office with hours is closed on the weekdays it names none for.
    closed:
      closedDates(changes, office.id).has(date) || (office.hours.length > 0 && day === undefined),
  };
}

/** The office a provider's weekly hours use most, so that one who is off still has a place. */
function homeOf(rows: readonly HoursRow[]): string | null {
  const counts = [...Map.groupBy(rows, ({ officeId }) => officeId)].toSorted(
    ([a, first], [b, second]) => second.length - first.length || a.localeCompare(b),
  );
  return counts.at(0)?.[0] ?? null;
}

function timeOffOn({ exceptions }: Hours, date: string): DayHoursProvider["timeOff"] {
  const day = daySpan(date);
  return exceptions
    .filter((exception) => exception.kind === "unavailable" && overlaps(exception, day))
    .toSorted((a, b) => a.from - b.from || a.id.localeCompare(b.id))
    .flatMap(({ reason, from, until }) =>
      reason === null
        ? []
        : [
            {
              reason,
              startMinute: from <= day.from ? 0 : wallTime(from).minute,
              endMinute: until >= day.until ? DAY_MINUTES : wallTime(until).minute,
            },
          ],
    );
}

function toBooking(visit: Visit, names: ReadonlyMap<string, string>): DayHoursBooking {
  const patientName = names.get(visit.patientId);
  if (patientName === undefined) throw new MedplumFailure("integrity");
  return {
    id: visit.id,
    locationId: visit.officeId,
    startsAt: visit.startsAt,
    endsAt: visit.endsAt,
    status: visit.status,
    patientName,
    patientListName: listNameOf(patientName),
  };
}

function toProvider(
  provider: Provider,
  hours: Hours,
  {
    date,
    officeIds,
    bookings,
  }: {
    readonly date: string;
    readonly officeIds: readonly string[];
    readonly bookings: readonly DayHoursBooking[];
  },
): DayHoursProvider {
  const current = provider.hours.filter((row) => isValidOn(row, date));
  return {
    id: provider.id,
    name: provider.name,
    version: String(provider.version),
    windows: dayLayer(hours, officeIds, date).map(({ officeId, ...window }) => ({
      ...window,
      locationId: officeId,
    })),
    weekly: rowsOn(provider.hours, date)
      .toSorted((a, b) => a.openMinute - b.openMinute || a.id.localeCompare(b.id))
      .map(({ officeId, openMinute, closeMinute }) => ({
        locationId: officeId,
        openMinute,
        closeMinute,
      })),
    homeLocationId: homeOf(current),
    usualWeekdays: [...new Set(current.map(({ weekday }) => weekday))].toSorted((a, b) => a - b),
    timeOff: timeOffOn(hours, date),
    bookings,
  };
}

async function assemble(reader: FhirReader, date: string): Promise<DayHoursOutcome> {
  const now = new Date();
  const practice = await readPractice(reader);
  const calendar = await readCalendar(reader, practice, { first: date, last: date });
  const providers = inOrder(
    practice.providers.filter(({ active, bookable }) => active && bookable),
  );
  const visits = calendar.visits.filter(
    (visit) =>
      wallTime(Date.parse(visit.startsAt)).date === date &&
      isKept(visit) &&
      providers.some(({ id }) => id === visit.providerId),
  );
  const names = await readPatientNames(reader, visits);
  const offices = inNameOrder(practice.offices.filter(({ active }) => active));
  const officeIds = offices.map(({ id }) => id);
  return {
    ok: true,
    observedAt: now.toISOString(),
    today: practiceDate(now),
    date,
    weekday: weekdayOf(date),
    locations: offices.map((office) => toLocation(office, calendar, date)),
    providers: providers.map((provider) =>
      toProvider(provider, hoursOf(provider, calendar), {
        date,
        officeIds,
        bookings: visits
          .filter(({ providerId }) => providerId === provider.id)
          .map((visit) => toBooking(visit, names)),
      }),
    ),
  };
}

/** One day's hours, for an administrator. */
export async function readDayHours(
  actor: Pick<Actor, "id" | "role">,
  date: string,
  reader?: FhirReader,
): Promise<DayHoursOutcome> {
  if (actor.role !== "admin") return { ok: false, code: "forbidden" };
  if (!dateSchema.safeParse(date).success) return { ok: false, code: "invalid_command" };
  return answerRead<DayHoursOutcome>(actor, {
    action: "schedule.day_hours",
    reader,
    assemble: async (fhir) => assemble(fhir, date),
    shows: (answer) =>
      answer.ok
        ? { count: answer.providers.reduce((sum, { bookings }) => sum + bookings.length, 0) }
        : null,
  });
}
