import "server-only";

import type { OpenTimeType } from "@/domains/scheduling/contract/appointment-card";
import type { Named, SchedulingReadOutcome } from "@/domains/scheduling/contract/commands";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { Location, Patient, Practitioner, Schedule, Stored } from "@/platform/medplum/fhir";
import { idFrom } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { DAY_MS, dayEnd, dayStart, isoAt, MINUTE_MS } from "@/platform/time/practice-clock";

import type { Hours } from "./model";
import { fromClosureSlot, fromExceptionSlot } from "./records/calendar-slots";
import type { StoredClosure, StoredException } from "./records/calendar-slots";
import { fromConfiguration } from "./records/configuration-record";
import type { StoredConfiguration } from "./records/configuration-record";
import { fromLocation } from "./records/office-record";
import type { Office } from "./records/office-record";
import { fromPractitioner, schedulesFor } from "./records/provider-record";
import type { Provider } from "./records/provider-record";
import type { Service } from "./records/scheduling-parameters";
import { fromAppointment, HELD_STATUSES } from "./records/visit-record";
import type { Visit } from "./records/visit-record";
import { fromServices } from "./records/visit-type-record";
import type { VisitType } from "./records/visit-type-record";

/* The practice's calendar as it stands: who works where, what can be booked, and what is on it. */

export interface Practice {
  readonly configuration: StoredConfiguration;
  readonly offices: readonly Office[];
  readonly providers: readonly Provider[];
  readonly types: readonly VisitType[];
}

const byActor = (schedules: readonly Stored<Schedule>[], type: "Location" | "Practitioner") =>
  Map.groupBy(schedules, (schedule) => idFrom(schedule.actor.at(0), type));

/** Reads everything the settings hold. The practice is small, so it is always read whole. */
export async function readPractice(reader: FhirReader): Promise<Practice> {
  const uses = ["calendar", "extras", "hours", "office"];
  const [basic, services, { matches: schedules, included: actors }] = await Promise.all([
    reader.only("Basic", { identifier: token(IDENTIFIER.schedule, PRACTICE) }),
    reader.all("HealthcareService"),
    reader.all("Schedule", {
      "service-category": uses.map((use) => token(SYSTEM.scheduleUse, use)).join(","),
      _include: "Schedule:actor",
    }),
  ]);
  if (basic === null) throw new MedplumFailure("integrity");
  const configuration = fromConfiguration(basic);

  const officeSchedules = byActor(schedulesFor(schedules, "office"), "Location");
  const offices = actors
    .filter((actor): actor is Stored<Location> => actor.resourceType === "Location")
    .map((location) => {
      const own = officeSchedules.get(location.id) ?? [];
      if (own.length !== 1) throw new MedplumFailure("integrity");
      return fromLocation(location, own[0]);
    });
  const providerSchedules = byActor(schedules, "Practitioner");
  const providers = actors
    .filter((actor): actor is Stored<Practitioner> => actor.resourceType === "Practitioner")
    .map((practitioner) =>
      fromPractitioner(practitioner, providerSchedules.get(practitioner.id) ?? []),
    );
  // A schedule whose owner this caller cannot see would leave a provider out without a word.
  if (
    offices.length + providers.length !==
    new Set(schedules.map(({ actor }) => actor[0].reference)).size
  ) {
    throw new MedplumFailure("integrity");
  }
  const types = fromServices(
    services.matches,
    offices.map(({ id }) => id),
    configuration,
  );
  return { configuration, offices, providers, types };
}

/** The office, provider or type a visit names, which is always there. */
export const known = <T extends { readonly id: string }>(items: readonly T[], id: string): T => {
  const found = items.find((item) => item.id === id);
  if (found === undefined) throw new MedplumFailure("integrity");
  return found;
};

/** The providers whose time can be booked, in the order staff gave them. */
export const bookableProviders = ({ providers }: Pick<Practice, "providers">) =>
  inOrder(providers.filter(({ active, bookable }) => active && bookable));

const byName = (a: { readonly name: string }, b: { readonly name: string }) => {
  const [left, right] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return left < right ? -1 : left > right ? 1 : 0;
};
const byId = (a: { readonly id: string }, b: { readonly id: string }) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const inNameOrder = <T extends { readonly name: string; readonly id: string }>(
  items: readonly T[],
): readonly T[] => items.toSorted((a, b) => byName(a, b) || byId(a, b));

/** The order staff gave them. */
export const inOrder = <
  T extends { readonly position: number; readonly name: string; readonly id: string },
>(
  items: readonly T[],
): readonly T[] => items.toSorted((a, b) => a.position - b.position || byName(a, b) || byId(a, b));

/** The type openings are counted by where nobody chose one: the shortest that can be booked. */
export const referenceType = (types: readonly VisitType[]): VisitType | null =>
  types
    .filter(({ active, archived }) => active && !archived)
    .toSorted(
      (a, b) =>
        a.durationMinutes - b.durationMinutes ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )
    .at(0) ?? null;

/** Every service of some visit types, which is what a provider's schedules offer. */
export const servicesOf = (types: readonly VisitType[]): readonly Service[] =>
  types.flatMap((type) =>
    [...type.services].map(([officeId, service]) => ({
      typeId: type.id,
      officeId,
      serviceId: service.id,
    })),
  );

/** The services of the types a provider offers. Deleted types are nobody's. */
export function offeredBy({ types }: Practice, typeIds: readonly string[]): readonly Service[] {
  const offered = new Set(typeIds);
  return servicesOf(types.filter(({ id }) => offered.has(id)));
}

/** Part of the calendar, in epoch milliseconds; without an end it is everything from then on. */
interface Range {
  readonly from: number;
  readonly until?: number;
}

/** Search parameters for what overlaps a range. */
const overlapping = ({ from, until }: Range, start: string): SearchParams => ({
  ...(until === undefined ? {} : { [start]: `lt${isoAt(until)}` }),
  end: `gt${isoAt(from)}`,
});

/** What single days change about the weekly hours. */
export interface Changes {
  readonly exceptions: ReadonlyMap<string, readonly StoredException[]>;
  readonly closures: readonly StoredClosure[];
}

export async function readChanges(
  reader: FhirReader,
  { offices, providers }: Pick<Practice, "offices" | "providers">,
  range: Range,
): Promise<Changes> {
  const { matches } = await reader.all("Slot", {
    ...overlapping(range, "start"),
    "service-category": ["blocked", "closure", "extra"]
      .map((use) => token(SYSTEM.slotUse, use))
      .join(","),
  });
  const officeBySchedule = new Map(offices.map(({ id, schedule }) => [schedule.id, id]));
  const providerBySchedule = new Map(
    providers.flatMap(({ id, calendar, extras }) => [
      [calendar.id, id],
      [extras.id, id],
    ]),
  );
  const exceptions = new Map<string, StoredException[]>();
  const closures: StoredClosure[] = [];
  for (const slot of matches) {
    const scheduleId = idFrom(slot.schedule, "Schedule") ?? "";
    const officeId = officeBySchedule.get(scheduleId);
    const providerId = providerBySchedule.get(scheduleId);
    if (officeId !== undefined) {
      const closure = fromClosureSlot(slot, officeId);
      if (closure !== null) closures.push(closure);
    } else if (providerId === undefined) {
      throw new MedplumFailure("integrity");
    } else {
      const exception = fromExceptionSlot(slot);
      if (exception !== null) {
        exceptions.set(providerId, [...(exceptions.get(providerId) ?? []), exception]);
      }
    }
  }
  return { exceptions, closures };
}

/** When a provider works, with what single days change. */
export const hoursOf = (provider: Provider, { exceptions }: Changes): Hours => ({
  rows: provider.hours,
  exceptions: exceptions.get(provider.id) ?? [],
});

/** Nothing is kept clear for longer than this before or after a visit. */
const MAX_PREPARATION_MS = 720 * MINUTE_MS;

/** The visits whose time, preparation included, may reach into a range. Cancelled ones hold none. */
export async function readVisits(
  reader: FhirReader,
  { from, until }: Range,
  params: SearchParams = {},
): Promise<readonly Visit[]> {
  const { matches } = await reader.all("Appointment", {
    status: HELD_STATUSES,
    ...params,
    ...overlapping(
      {
        from: from - MAX_PREPARATION_MS,
        ...(until === undefined ? {} : { until: until + MAX_PREPARATION_MS }),
      },
      "date",
    ),
  });
  return matches
    .map((appointment) => fromAppointment(appointment))
    .toSorted((a, b) => a.startsAt.localeCompare(b.startsAt) || byId(a, b));
}

/** What is on the calendar around some dates. */
export interface Calendar extends Changes {
  readonly visits: readonly Visit[];
}

/**
 * Reads the calendar for some dates, and as far to either side as the longest visit reaches, so
 * that a decision about any time on them sees everything that could overlap it.
 */
export async function readCalendar(
  reader: FhirReader,
  practice: Practice,
  { first, last }: { readonly first: string; readonly last: string },
  visitsOf: SearchParams = {},
): Promise<Calendar> {
  const range = { from: dayStart(first) - 2 * DAY_MS, until: dayEnd(last) + 3 * DAY_MS };
  const [changes, visits] = await Promise.all([
    readChanges(reader, practice, range),
    readVisits(reader, range, visitsOf),
  ]);
  return { ...changes, visits };
}

/** Search parameters for the visits of some providers. */
export const visitsWith = (providerIds: readonly string[]): SearchParams => ({
  practitioner: providerIds.map((id) => `Practitioner/${id}`).join(","),
});

export const closedDates = ({ closures }: Changes, officeId: string): ReadonlySet<string> =>
  new Set(closures.filter((closure) => closure.officeId === officeId).map(({ date }) => date));

/** The names of the patients some visits are for. */
export async function readPatientNames(
  reader: FhirReader,
  visits: readonly Visit[],
): Promise<ReadonlyMap<string, string>> {
  const patients = await reader.many(
    "Patient",
    visits.map(({ patientId }) => patientId),
  );
  return new Map(patients.map((patient) => [patient.id, shownName(patient)]));
}

/** The word a patient is listed under. */
export const listNameOf = (name: string) => /\S+$/u.exec(name)?.[0] ?? name;

/** What a record is called where only its name is needed. */
function shownName(patient: Stored<Patient>): string {
  const text = patient.name?.at(0)?.text;
  if (text === undefined) throw new MedplumFailure("integrity");
  return text;
}

/** Every scheduling command signs under one label and tells its kind apart by `action`. */
export const SCHEDULING_SIGNING = { label: "scheduling-command" } as const;

const readPracticeAs = async <Result extends object>(
  actor: Pick<Actor, "id">,
  action: string,
  project: (practice: Practice) => Result,
  reader?: FhirReader,
): Promise<SchedulingReadOutcome<Result>> =>
  answerRead(actor, {
    action,
    reader,
    assemble: async (fhir) => ({ ok: true, ...project(await readPractice(fhir)) }),
    shows: () => null,
  });

const toChoices = (items: readonly Named[]) => items.map(({ id, name }) => ({ id, name }));

export const readProviderChoices = async (actor: Pick<Actor, "id">, reader?: FhirReader) =>
  readPracticeAs(
    actor,
    "schedule.providers",
    ({ providers }) => ({
      items: toChoices(inNameOrder(providers.filter(({ active }) => active))),
    }),
    reader,
  );

export const readTypeChoices = async (actor: Pick<Actor, "id">, reader?: FhirReader) =>
  readPracticeAs(
    actor,
    "schedule.types",
    ({ types }) => ({ items: toChoices(inOrder(types.filter(({ active }) => active))) }),
    reader,
  );

/** Active visit types a provider offers, for the open-time booking card (no PHI or visit reads). */
export const readProviderTypes = async (
  actor: Pick<Actor, "id">,
  providerId: string,
  reader?: FhirReader,
): Promise<SchedulingReadOutcome<{ readonly types: readonly OpenTimeType[] }>> =>
  readPracticeAs(
    actor,
    "schedule.provider_types",
    ({ providers, types }) => {
      const offered = new Set(providers.find(({ id }) => id === providerId)?.typeIds ?? []);
      return {
        types: inOrder(
          types.filter(({ id, active, archived }) => active && !archived && offered.has(id)),
        ).map(({ id, name, durationMinutes, version }) => ({
          id,
          name,
          durationMinutes,
          version: String(version),
        })),
      };
    },
    reader,
  );
