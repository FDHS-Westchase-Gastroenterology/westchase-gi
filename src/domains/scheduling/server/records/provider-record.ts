import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { periodsFrom } from "@/domains/scheduling/server/hours-rules";
import type { HoursPeriod } from "@/domains/scheduling/server/hours-rules";
import { MedplumFailure } from "@/platform/medplum/failure";
import { codeable, otherExtensions, refTo } from "@/platform/medplum/fhir";
import type { Practitioner, Schedule, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, MEDPLUM, SYSTEM } from "@/platform/medplum/names";
import {
  boolean,
  day,
  fields,
  flag,
  groups,
  instant,
  integer,
  native,
  orNull,
  reference,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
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

const weeklyWindow = fields({
  id: text("id", z.uuid()),
  officeId: reference("office", "Location"),
  weekday: integer("weekday", z.int().min(0).max(6)),
  openMinute: integer("open-minute", z.int()),
  closeMinute: integer("close-minute", z.int()),
  validFrom: day("valid-from"),
  validTo: orNull(day("valid-to")),
  /** Takes the office's own hours for the day, whatever they become. */
  followsOffice: flag("follows-office"),
});
export type HoursRow = RecordOf<typeof weeklyWindow>;

/** What the calendar holds of a provider, beside the name and credentials of the person. */
const providerFields = fields({
  name: native(z.string().min(1)),
  credentials: native(z.string().nullable()),
  /** A retired provider keeps their hours and types for a return. */
  active: native(z.boolean()),
  bookable: boolean("bookable"),
  position: integer("position", z.int()),
  createdAt: instant("created-at"),
  /** Moves on with every change; the others with changes to their own part. */
  version: version("record-version"),
  profileVersion: version("profile-version"),
  hoursVersion: version("hours-version"),
  typesVersion: version("types-version"),
  /** Every weekly window the provider has or had. */
  hours: groups("weekly-window", weeklyWindow),
  typeIds: native<readonly string[]>(z.array(z.string())),
});
export type ProviderRecord = RecordOf<typeof providerFields>;

export interface Provider extends ProviderRecord {
  readonly id: string;
  readonly practitioner: Stored<Practitioner>;
  readonly calendar: Stored<Schedule>;
  readonly extras: Stored<Schedule>;
  /** Every schedule of weekly hours, those out of use too. */
  readonly periods: readonly Stored<Schedule>[];
}

type ScheduleUse = "calendar" | "extras" | "hours" | "office";

function toPractitioner(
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

function toCalendar(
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
      ...withoutParameters(current, providerFields.names),
      ...(services.length === 0
        ? []
        : [schedulingParameters([...services.map((service) => forService(service)), always])]),
      ...providerFields.write(provider),
    ],
  };
}

const toExtras = (providerId: string): Schedule => ({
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
function savePeriods(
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
  const services = (calendar.serviceType ?? []).map((concept) => serviceIn(concept)?.typeId);
  return {
    ...whole(providerFields.schema, {
      ...providerFields.read(calendar),
      name: practitioner.name?.at(0)?.text,
      credentials: practitioner.qualification?.at(0)?.code.text ?? null,
      active: practitioner.active === true,
      typeIds: [...new Set(services.filter((typeId) => typeId !== undefined))],
    }),
    id: practitioner.id,
    practitioner,
    calendar,
    extras: extras[0],
    periods: schedulesFor(schedules, "hours"),
  };
}
