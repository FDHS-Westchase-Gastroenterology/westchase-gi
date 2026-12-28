import "server-only";

import type { z } from "zod";

import { fromPatient } from "@/domains/patients/server/patient-record";
import {
  monthAvailabilityInputSchema,
  monthSchema,
} from "@/domains/scheduling/contract/read-contracts";
import type {
  monthAvailabilityOutcomeSchema,
  MonthAvailabilityDay,
  MonthSummaryDay,
  monthSummaryOutcomeSchema,
} from "@/domains/scheduling/contract/read-contracts";
import { openTimes } from "@/domains/scheduling/server/discovery";
import { givenAt, workingAt } from "@/domains/scheduling/server/hours-rules";
import { inTurn } from "@/domains/scheduling/server/openings";
import {
  closedDates,
  hoursOf,
  inNameOrder,
  inOrder,
  readCalendar,
  readPractice,
  readVisits,
  referenceType,
} from "@/domains/scheduling/server/practice";
import type { Calendar, Practice } from "@/domains/scheduling/server/practice";
import type { Office } from "@/domains/scheduling/server/records/office-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { VisitType } from "@/domains/scheduling/server/records/visit-type-record";
import { visitSpan } from "@/domains/scheduling/server/visits/reservation";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { joined, overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import { datesBetween, dayEnd, dayStart, isoAt, MINUTE_MS } from "@/platform/time/practice-clock";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

import {
  clock,
  dateOf,
  PRACTICE_ZONE,
  refused,
  summaryOf,
  visitDate,
  wasSeen,
  workedOn,
} from "./grid-parts";
import { isAt, queryFor, readOpenings } from "./openings-read";
import type { Dates, Openings } from "./openings-read";

/* A month at a glance: how full each day is, and where a chosen type of visit could go. */

type SummaryOutcome = z.output<typeof monthSummaryOutcomeSchema>;
type AvailabilityOutcome = z.output<typeof monthAvailabilityOutcomeSchema>;

function datesOf(month: string): Dates {
  const [year = 0, number = 0] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${days}` };
}

const timed = (type: VisitType) => ({
  ...summaryOf(type),
  bufferBeforeMinutes: type.bufferBeforeMinutes,
  bufferAfterMinutes: type.bufferAfterMinutes,
});

/* How full each day is. */

interface SummaryDay {
  readonly date: string;
  readonly today: string;
  readonly providers: readonly Provider[];
  readonly openings: ReadonlyMap<string, Openings>;
}

function summarize(
  practice: Practice,
  calendar: Calendar,
  { date, today, providers, openings }: SummaryDay,
): MonthSummaryDay {
  const working = providers
    .map((provider) => ({ provider, worked: workedOn(provider, practice, calendar, date) }))
    .filter(({ worked }) => worked.length > 0);
  if (working.length === 0) {
    return { date, status: "closed", open: null, bookedShare: null, seen: null };
  }
  const visits = calendar.visits.filter((visit) => visitDate(visit) === date);
  if (date < today) {
    const seen = visits.filter((visit) => wasSeen(visit)).length;
    return { date, status: "past", open: null, bookedShare: null, seen };
  }
  const isCounted = ({ providerId, officeId }: Calendar["visits"][number]) =>
    providers.some(({ id }) => id === providerId) &&
    practice.offices.some(({ id, active }) => active && id === officeId);
  const booked = visits.filter((visit) => isCounted(visit)).length;
  const officeName = new Map(practice.offices.map(({ id, name }) => [id, name]));
  const rows = working.map(({ provider, worked }) => {
    const open = (openings.get(provider.id)?.openings ?? [])
      .map(({ startsAt }) => startsAt)
      .filter((startsAt) => dateOf(startsAt) === date);
    const names = new Set(worked.map(({ officeId }) => officeName.get(officeId) ?? ""));
    return {
      id: provider.id,
      name: provider.name,
      locations: [...names].toSorted((a, b) => a.localeCompare(b)),
      open: open.length,
      firstOpen: open.slice(0, 2).map((startsAt) => isoAt(startsAt)),
    };
  });
  const open = rows.reduce((sum, row) => sum + row.open, 0);
  return {
    date,
    status: open === 0 ? "full" : "open",
    open,
    bookedShare: open === 0 ? 1 : Math.round((booked / (booked + open)) * 10_000) / 10_000,
    seen: null,
    booked,
    capacity: booked + open,
    providers: rows,
  };
}

async function assembleSummary(reader: FhirReader, month: string): Promise<SummaryOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const practice = await readPractice(reader);
  const reference = referenceType(practice.types);
  if (reference === null) return refused("type_unavailable");
  const dates = datesOf(month);
  const calendar = await readCalendar(reader, practice, dates);
  const providers = inOrder(
    practice.providers.filter(({ active, bookable }) => active && bookable),
  );
  const openings = await readOpenings(reader, practice, calendar, {
    providers,
    dates,
    now: now.getTime(),
  });
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    month,
    timeZone: PRACTICE_ZONE,
    referenceType: timed(reference),
    days: datesBetween(dates.first, dates.last).map((date) =>
      summarize(practice, calendar, { date, today, providers, openings }),
    ),
  };
}

/** The month view: how many visits each practice day still has open. */
export async function readMonthSummary(
  actor: Pick<Actor, "id">,
  month: string,
  reader?: FhirReader,
): Promise<SummaryOutcome> {
  if (!monthSchema.safeParse(month).success) return refused("invalid_command");
  return answerRead<SummaryOutcome>(actor, {
    action: "schedule.month",
    reader,
    assemble: async (fhir) => assembleSummary(fhir, month),
    // Counts alone show nobody.
    shows: () => null,
  });
}

/* Where a visit could go. */

type Entry = MonthAvailabilityDay["providers"][number];

interface Choice {
  readonly practice: Practice;
  readonly calendar: Calendar;
  readonly type: VisitType;
  /** The offices the request would take, by name. */
  readonly offices: readonly Office[];
  /** The open starts for a provider at an office. */
  readonly startsFor: (providerId: string, officeId: string) => readonly number[];
}

/** One provider's day, an entry for each office they were given time at. */
function entriesFor(
  provider: Provider,
  date: string,
  { practice, calendar, type, offices, startsFor }: Choice,
): readonly Entry[] {
  const hours = hoursOf(provider, calendar);
  const at = { providerId: provider.id, providerName: provider.name };
  const entries = offices
    .filter(({ id }) => !closedDates(calendar, id).has(date) && givenAt(hours, id, date).length > 0)
    .map((office): Entry => {
      const booked = calendar.visits.filter(
        (visit) =>
          visit.providerId === provider.id &&
          visit.officeId === office.id &&
          visitDate(visit) === date,
      ).length;
      const free = startsFor(provider.id, office.id)
        .filter((startsAt) => dateOf(startsAt) === date)
        .map((startsAt) => ({ officeId: office.id, startsAt }));
      const open = inTurn(free, type, practice.configuration.bookingInterval);
      const isAway = joined(workingAt(hours, office.id, date)).length === 0;
      return {
        ...at,
        locationId: office.id,
        locationName: office.name,
        open: open.map(({ startsAt }) => ({ startsAt: isoAt(startsAt), time: clock(startsAt) })),
        booked,
        capacity: booked + open.length,
        reason: open.length > 0 ? null : isAway ? "time_off" : "booked_out",
      };
    });
  return entries.length > 0
    ? entries
    : [
        {
          ...at,
          locationId: null,
          locationName: null,
          open: [],
          booked: 0,
          capacity: 0,
          reason: "no_hours",
        },
      ];
}

/** When a patient is already somewhere else in the practice. */
async function heldByPatient(
  reader: FhirReader,
  patientId: string | null,
  { first, last }: Dates,
): Promise<readonly Span[] | "archived" | "missing"> {
  if (patientId === null) return [];
  const patient = await reader.read("Patient", patientId);
  if (patient === null) return "missing";
  if (fromPatient(patient).archivedAt !== null) return "archived";
  const range = { from: dayStart(first), until: dayEnd(addDays(last, 1)) };
  const visits = await readVisits(reader, range, { patient: `Patient/${patientId}` });
  return visits.map((visit) => visitSpan(visit));
}

async function assembleAvailability(
  reader: FhirReader,
  { month, appointmentTypeId, location, patientId }: z.output<typeof monthAvailabilityInputSchema>,
): Promise<AvailabilityOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const dates = datesOf(month);
  const [practice, held] = await Promise.all([
    readPractice(reader),
    heldByPatient(reader, patientId, dates),
  ]);
  if (held === "missing") return refused("patient_not_found");
  if (held === "archived") return refused("patient_archived");
  const type = practice.types.find(({ id }) => id === appointmentTypeId);
  if (type?.active !== true) return refused("type_unavailable");
  const offices = inNameOrder(practice.offices).flatMap((office) =>
    office.active &&
    office.requestLocation !== null &&
    (location === "any" || office.requestLocation === location)
      ? [{ office, requestLocation: office.requestLocation }]
      : [],
  );
  if (offices.length === 0) return refused("location_unavailable");

  const calendar = await readCalendar(reader, practice, dates);
  const chosen = inOrder(
    practice.providers.filter(
      (provider) =>
        provider.active &&
        provider.bookable &&
        provider.typeIds.includes(type.id) &&
        offices.some(({ office }) => isAt(provider, office, calendar, dates)),
    ),
  );
  const queries = chosen.flatMap((provider) =>
    offices
      .filter(({ office }) => isAt(provider, office, calendar, dates))
      .map(({ office }) => queryFor({ provider, office, type }, calendar, dates)),
  );
  const { bookingInterval } = practice.configuration;
  const found = await openTimes(reader, queries, {
    step: bookingInterval,
    bookingInterval,
    now: now.getTime(),
  });
  const isFree = (startsAt: number) => {
    const visit = { from: startsAt, until: startsAt + type.durationMinutes * MINUTE_MS };
    return !held.some((span) => overlaps(span, visit));
  };
  const choice: Choice = {
    practice,
    calendar,
    type,
    offices: offices.map(({ office }) => office),
    startsFor: (providerId, officeId) =>
      queries.flatMap(({ provider, office }, index) =>
        provider.id === providerId && office.id === officeId
          ? found[index].filter((startsAt) => isFree(startsAt))
          : [],
      ),
  };
  const days = datesBetween(dates.first, dates.last).map((date): MonthAvailabilityDay => {
    const providers =
      date < today ? [] : chosen.flatMap((provider) => entriesFor(provider, date, choice));
    const total = (count: (entry: Entry) => number) =>
      providers.reduce((sum, entry) => sum + count(entry), 0);
    return {
      date,
      past: date < today,
      open: total(({ open }) => open.length),
      booked: total(({ booked }) => booked),
      capacity: total(({ capacity }) => capacity),
      providers,
    };
  });
  const seenAt = (providerId: string, officeId: string) =>
    days.some(({ providers }) =>
      providers.some((entry) => entry.providerId === providerId && entry.locationId === officeId),
    );
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    month,
    timeZone: PRACTICE_ZONE,
    appointmentType: timed(type),
    locations: offices.map(({ office: { id, name }, requestLocation }) => ({
      id,
      name,
      requestLocation,
    })),
    providers: chosen
      .map(({ id, name }) => ({
        id,
        name,
        locations: offices
          .filter(({ office }) => seenAt(id, office.id))
          .map(({ office }) => ({ id: office.id, name: office.name })),
      }))
      .filter(({ locations }) => locations.length > 0),
    days,
  };
}

/** The month a patient can be booked into: one type's open starts, per provider and day. */
export async function readMonthAvailability(
  actor: Pick<Actor, "id">,
  input: z.input<typeof monthAvailabilityInputSchema>,
  reader?: FhirReader,
): Promise<AvailabilityOutcome> {
  const parsed = monthAvailabilityInputSchema.safeParse(input);
  if (!parsed.success) return refused("invalid_command");
  return answerRead<AvailabilityOutcome>(actor, {
    action: "schedule.availability",
    reader,
    assemble: async (fhir) => assembleAvailability(fhir, parsed.data),
    // Which times suit a patient says when they are somewhere else.
    shows: (answer) =>
      answer.ok && parsed.data.patientId !== null
        ? { about: `Patient/${parsed.data.patientId}` }
        : null,
  });
}
