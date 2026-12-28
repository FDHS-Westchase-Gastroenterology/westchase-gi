import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { periodsFrom } from "@/domains/scheduling/server/hours-rules";
import type { HoursPeriod } from "@/domains/scheduling/server/hours-rules";
import type { HoursRow, ProviderRecord } from "@/domains/scheduling/server/model";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  booleanIn,
  codeable,
  extBoolean,
  extDate,
  extensionsOf,
  extGroup,
  extInstant,
  extInteger,
  extReference,
  extString,
  instantIn,
  integerIn,
  dateIn,
  otherExtensions,
  referenceIn,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Extension, Practitioner, Schedule, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, MEDPLUM, SYSTEM } from "@/platform/medplum/names";
import type { Transaction } from "@/platform/medplum/transaction";
import { dayStart } from "@/platform/time/practice-clock";

import {
  always,
  anyService,
  forService,
  schedulingParameters,
  serviceIn,
  serviceType,
  timezone,
  weekly,
} from "./scheduling-parameters";
import type { Service } from "./scheduling-parameters";

/* A provider is a `Practitioner` with their own `Schedule`s, because Medplum lets one schedule
   have one set of weekly hours:

   - the calendar never closes by itself. It holds what is booked and what is taken out of the
     hours, and what the provider offers. The weekly windows as staff wrote them are kept on it.
   - the extras hold single stretches of time added to the hours.
   - one schedule for each period of weekly hours, bounded by the days it holds for. They are
     worked out from the windows on the calendar and nothing refers to them.

   Time can be booked where the hours or the extras are open and the calendar is free. */

export interface Provider extends ProviderRecord {
  readonly id: string;
  readonly practitioner: Stored<Practitioner>;
  readonly calendar: Stored<Schedule>;
  readonly extras: Stored<Schedule>;
  /** Every schedule of weekly hours, those out of use too. */
  readonly periods: readonly Stored<Schedule>[];
}

export type ScheduleUse = "calendar" | "extras" | "hours" | "office";

const OWN = [
  "bookable",
  "position",
  "created-at",
  "record-version",
  "profile-version",
  "hours-version",
  "types-version",
  "weekly-window",
] as const;

const providerSchema = z.object({
  name: z.string().min(1),
  bookable: z.boolean(),
  position: z.int(),
  createdAt: z.iso.datetime(),
  version: z.int().positive(),
  profileVersion: z.int().positive(),
  hoursVersion: z.int().positive(),
  typesVersion: z.int().positive(),
  hours: z.array(
    z.object({
      id: z.uuid(),
      officeId: z.string(),
      weekday: z.int().min(0).max(6),
      openMinute: z.int(),
      closeMinute: z.int(),
      validFrom: z.iso.date(),
      validTo: z.iso.date().nullable(),
      followsOffice: z.boolean(),
    }),
  ),
});

const windowExtension = (row: HoursRow): Extension =>
  extGroup("weekly-window", [
    ...extString("id", row.id),
    ...extReference("office", "Location", row.officeId),
    ...extInteger("weekday", row.weekday),
    ...extInteger("open-minute", row.openMinute),
    ...extInteger("close-minute", row.closeMinute),
    ...extDate("valid-from", row.validFrom),
    ...extDate("valid-to", row.validTo),
    ...extBoolean("follows-office", row.followsOffice ? true : null),
  ]);

const windowIn = (group: Extension) => ({
  id: stringIn(group, "id"),
  officeId: referenceIn(group, "office", "Location"),
  weekday: integerIn(group, "weekday"),
  openMinute: integerIn(group, "open-minute"),
  closeMinute: integerIn(group, "close-minute"),
  validFrom: dateIn(group, "valid-from"),
  validTo: dateIn(group, "valid-to"),
  followsOffice: booleanIn(group, "follows-office") === true,
});

export function toPractitioner(
  { name, credentials, active }: Pick<ProviderRecord, "active" | "credentials" | "name">,
  { providerKey, current }: { readonly providerKey: string; readonly current?: Practitioner },
): Practitioner {
  const { qualification: _credentials, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "Practitioner",
    active,
    identifier: [{ system: IDENTIFIER.provider, value: providerKey }],
    name: [{ use: "official", text: name }],
    ...(credentials === null ? {} : { qualification: [{ code: { text: credentials } }] }),
    extension: [
      ...(current?.extension?.filter(({ url }) => url !== MEDPLUM.timezone) ?? []),
      timezone,
    ],
  };
}

const usedFor = (use: ScheduleUse) => ({ serviceCategory: [codeable(SYSTEM.scheduleUse, use)] });

const withoutParameters = (schedule: Schedule | undefined, own: readonly string[]) =>
  otherExtensions(schedule, own).filter(({ url }) => url !== MEDPLUM.schedulingParameters);

export function toCalendar(
  provider: ProviderRecord,
  { providerId, services }: { readonly providerId: string; readonly services: readonly Service[] },
  current?: Schedule,
): Schedule {
  const { serviceType: _services, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "Schedule",
    active: provider.active && provider.bookable,
    ...usedFor("calendar"),
    ...(services.length === 0
      ? {}
      : { serviceType: services.map((service) => serviceType(service)) }),
    actor: [refTo("Practitioner", providerId)],
    extension: [
      ...withoutParameters(current, OWN),
      ...(services.length === 0
        ? []
        : [schedulingParameters([...services.map((service) => forService(service)), always])]),
      ...extBoolean("bookable", provider.bookable),
      ...extInteger("position", provider.position),
      ...extInstant("created-at", provider.createdAt),
      ...extInteger("record-version", provider.version),
      ...extInteger("profile-version", provider.profileVersion),
      ...extInteger("hours-version", provider.hoursVersion),
      ...extInteger("types-version", provider.typesVersion),
      ...provider.hours.map((row) => windowExtension(row)),
    ],
  };
}

export const toExtras = (providerId: string): Schedule => ({
  resourceType: "Schedule",
  active: true,
  ...usedFor("extras"),
  serviceType: [anyService],
  actor: [refTo("Practitioner", providerId)],
});

function toPeriod(
  { from, until, rows }: HoursPeriod,
  { providerId, services }: { readonly providerId: string; readonly services: readonly Service[] },
  current?: Schedule,
): Schedule {
  const { serviceType: _services, ...kept } = current ?? {};
  const offices = [...new Set(rows.map((row) => row.officeId))].toSorted((a, b) =>
    a.localeCompare(b),
  );
  return {
    ...kept,
    resourceType: "Schedule",
    active: true,
    ...usedFor("hours"),
    ...(services.length === 0
      ? {}
      : { serviceType: services.map((service) => serviceType(service)) }),
    actor: [refTo("Practitioner", providerId)],
    planningHorizon: {
      start: new Date(dayStart(from)).toISOString(),
      ...(until === null ? {} : { end: new Date(dayStart(until)).toISOString() }),
    },
    extension: [
      ...withoutParameters(current, []),
      ...offices.flatMap((officeId) => {
        const offered = services.filter((service) => service.officeId === officeId);
        return offered.length === 0
          ? []
          : [
              schedulingParameters([
                ...offered.map((service) => forService(service)),
                weekly(rows.filter((row) => row.officeId === officeId)),
              ]),
            ];
      }),
    ],
  };
}

/** What a schedule says, without what the server and the transaction stamp on it. */
const content = ({ id: _id, meta: _meta, extension, ...rest }: Schedule) => ({
  ...rest,
  extension: otherExtensions({ extension }, ["change"]),
});

interface Offer {
  /** The services of the provider's types, at every office. */
  readonly services: readonly Service[];
  /** The practice's date: hours that ended before it are history and stay as they are. */
  readonly today: string;
}

/** Brings the schedules of a provider's weekly hours in line, touching only those that differ. */
export function savePeriods(
  tx: Transaction,
  { providerId, periods }: { readonly providerId: string; readonly periods: Provider["periods"] },
  rows: readonly HoursRow[],
  { services, today }: Offer,
): void {
  const midnight = new Date(dayStart(today)).toISOString();
  const isOver = ({ active, planningHorizon }: Schedule) =>
    active !== true || (planningHorizon?.end !== undefined && planningHorizon.end <= midnight);
  const free = new Set(periods);
  const wanted = periodsFrom(rows, today).filter((period) => {
    const kept = [...free].find((schedule) =>
      isDeepStrictEqual(
        content(toPeriod(period, { providerId, services }, schedule)),
        content(schedule),
      ),
    );
    if (kept !== undefined) free.delete(kept);
    return kept === undefined;
  });
  // Those that must change anyway are used again first, then those whose days are over.
  const spare = [...free].toSorted((a, b) => Number(isOver(a)) - Number(isOver(b)));
  for (const period of wanted) {
    const used = spare.shift();
    const next = toPeriod(period, { providerId, services }, used);
    if (used === undefined) tx.create({ ...next, id: undefined });
    else tx.update(used, next);
  }
  for (const schedule of spare) {
    if (!isOver(schedule)) tx.update(schedule, { ...schedule, active: false });
  }
}

/** Writes a provider as a command leaves them. */
export function saveProvider(
  tx: Transaction,
  current: Provider,
  next: ProviderRecord,
  offer: Offer,
): void {
  const { practitioner, calendar } = current;
  const providerKey = practitioner.identifier?.at(0)?.value ?? current.id;
  if (
    next.name !== current.name ||
    next.credentials !== current.credentials ||
    next.active !== current.active
  ) {
    tx.update(practitioner, toPractitioner(next, { providerKey, current: practitioner }));
  }
  tx.update(
    calendar,
    toCalendar(next, { providerId: current.id, services: offer.services }, calendar),
  );
  savePeriods(tx, { providerId: current.id, periods: current.periods }, next.hours, offer);
}

/** Adds a provider and returns the reference the rest of the transaction knows them by. */
export function addProvider(
  tx: Transaction,
  provider: ProviderRecord,
  { providerKey, ...offer }: Offer & { readonly providerKey: string },
): string {
  const providerId = tx.create({ ...toPractitioner(provider, { providerKey }), id: undefined });
  tx.create({
    ...toCalendar(provider, { providerId, services: offer.services }),
    id: undefined,
  });
  tx.create({ ...toExtras(providerId), id: undefined });
  savePeriods(tx, { providerId, periods: [] }, provider.hours, offer);
  return providerId;
}

const scheduleUse = (schedule: Schedule) =>
  schedule.serviceCategory
    ?.flatMap(({ coding }) => coding ?? [])
    .find(({ system }) => system === SYSTEM.scheduleUse)?.code;

/** The schedules used in one way. */
export const schedulesFor = (schedules: readonly Stored<Schedule>[], use: ScheduleUse) =>
  schedules.filter((schedule) => scheduleUse(schedule) === use);

/** A provider from their record and every schedule that is theirs. */
export function fromPractitioner(
  practitioner: Stored<Practitioner>,
  schedules: readonly Stored<Schedule>[],
): Provider {
  const calendars = schedulesFor(schedules, "calendar");
  const extras = schedulesFor(schedules, "extras");
  // Two calendars could each hold a visit at the same time.
  if (calendars.length !== 1 || extras.length !== 1) throw new MedplumFailure("integrity");
  const [calendar] = calendars;
  const parsed = providerSchema.safeParse({
    name: practitioner.name?.at(0)?.text,
    bookable: booleanIn(calendar, "bookable"),
    position: integerIn(calendar, "position"),
    createdAt: instantIn(calendar, "created-at"),
    version: integerIn(calendar, "record-version"),
    profileVersion: integerIn(calendar, "profile-version"),
    hoursVersion: integerIn(calendar, "hours-version"),
    typesVersion: integerIn(calendar, "types-version"),
    hours: extensionsOf(calendar, "weekly-window").map((group) => windowIn(group)),
  });
  if (!parsed.success) throw new MedplumFailure("integrity");
  const services = (calendar.serviceType ?? []).map((concept) => serviceIn(concept)?.typeId);
  return {
    ...parsed.data,
    id: practitioner.id,
    credentials: practitioner.qualification?.at(0)?.code.text ?? null,
    active: practitioner.active === true,
    typeIds: [...new Set(services.filter((typeId) => typeId !== undefined))],
    practitioner,
    calendar,
    extras: extras[0],
    periods: schedulesFor(schedules, "hours"),
  };
}
