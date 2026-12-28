import { badRequest, OperationOutcomeError } from "@medplum/core";
import type {
  Appointment,
  Bundle,
  CodeableConcept,
  Extension,
  HealthcareService,
  Resource,
  Schedule,
  Slot,
} from "@medplum/fhirtypes";

import { joined, overlaps, shared, without } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import {
  datesBetween,
  instantAt,
  MINUTE_MS,
  onGrid,
  wallTime,
  weekdayOf,
} from "@/platform/time/practice-clock";
import { addDays } from "@/platform/time/week-calendar";

/* `Appointment/$find` for the local server, worked out from the stored records as the pinned
   server does it, for the parameters this app uses. Every schedule must be in the practice's time
   zone. The same tests run against the real operation in the integration workflow. */

const PARAMETERS = "https://medplum.com/fhir/StructureDefinition/SchedulingParameters";
const CAPACITY = "https://medplum.com/fhir/StructureDefinition/SchedulingSlotCapacity";
const REFERENCE = "https://medplum.com/fhir/service-type-reference";
const TIMEZONE = "http://hl7.org/fhir/StructureDefinition/timezone";
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_MS = 1440 * MINUTE_MS;
/** The most slots the server reads for one search. */
const MAX_SLOTS = 1000;

export interface FindSource {
  readonly read: (reference: string) => Promise<Resource>;
  /** The slots of some schedules that overlap a span. */
  readonly slots: (scheduleIds: readonly string[], span: Span) => Promise<readonly Slot[]>;
}

interface Weekly {
  readonly days: readonly string[];
  readonly start: string;
  readonly end: string;
}

interface Parameters {
  readonly duration: number;
  readonly before: number;
  readonly after: number;
  readonly interval: number;
  readonly capacity: number;
  readonly weekly: readonly Weekly[];
}

const refuse = (reason: string): never => {
  throw new OperationOutcomeError(badRequest(reason));
};

const members = (extension: Extension | undefined, url: string) =>
  extension?.extension?.filter((member) => member.url === url) ?? [];

function minutes(extension: Extension | undefined, url: string): number | undefined {
  const duration = members(extension, url).at(0)?.valueDuration;
  if (duration !== undefined && duration.unit !== "min") refuse("Only minutes are used here");
  return duration?.value;
}

const MIDNIGHT = "00:00:00";
const whole = (days: readonly string[]): Weekly => ({ days, start: MIDNIGHT, end: MIDNIGHT });

function weeklyOf(availability: Extension): readonly Weekly[] {
  return members(availability, "availableTime").flatMap((time) => {
    const days = members(time, "daysOfWeek").map(({ valueCode }) => valueCode ?? "");
    if (members(time, "allDay").at(0)?.valueBoolean === true) return [whole(days)];
    const start = members(time, "availableStartTime").at(0)?.valueTime;
    const end = members(time, "availableEndTime").at(0)?.valueTime;
    return start === undefined || end === undefined ? [] : [{ days, start, end }];
  });
}

function parametersOf(schedule: Schedule, service: HealthcareService): Parameters {
  const own = service.extension?.find(({ url }) => url === PARAMETERS);
  const matching = (schedule.extension ?? []).filter(
    (extension) =>
      extension.url === PARAMETERS &&
      members(extension, "service").some(
        ({ valueReference }) => valueReference?.reference === `HealthcareService/${service.id}`,
      ),
  );
  if (matching.length > 1) refuse("Schedule has too many scheduling parameters extensions");
  const [extension] = matching;
  const value = (url: string, otherwise: number) =>
    minutes(extension, url) ?? minutes(own, url) ?? otherwise;
  const availability = members(extension, "availability");
  const times = service.availableTime?.flatMap((time): Weekly[] => {
    const days = time.daysOfWeek ?? [];
    if (time.allDay === true) return [whole(days)];
    const { availableStartTime: start, availableEndTime: end } = time;
    return start === undefined || end === undefined ? [] : [{ days, start, end }];
  });
  const duration = value("duration", 0);
  if (duration === 0) refuse("Scheduling parameter attribute 'duration' is missing");
  return {
    duration,
    before: value("bufferBefore", 0),
    after: value("bufferAfter", 0),
    interval: value("alignmentInterval", 60),
    capacity:
      members(extension, "slotCapacity").at(0)?.valuePositiveInt ??
      members(own, "slotCapacity").at(0)?.valuePositiveInt ??
      1,
    weekly:
      availability.length > 0
        ? availability.flatMap((one) => weeklyOf(one))
        : (times ?? [whole(WEEKDAYS)]),
  };
}

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Weekly hours laid on the dates a span touches, starting a day early for what runs past midnight. */
function openIn({ weekly }: Parameters, span: Span): readonly Span[] {
  const first = addDays(wallTime(span.from).date, -1);
  return datesBetween(first, wallTime(span.until).date).flatMap((date) =>
    weekly
      .filter(({ days }) => days.includes(WEEKDAYS[weekdayOf(date)]))
      .map(({ start, end }) => {
        const from = instantAt(date, minuteOf(start));
        const until = instantAt(date, minuteOf(end));
        return { from, until: until > from ? until : instantAt(addDays(date, 1), minuteOf(end)) };
      }),
  );
}

const spanOf = ({ start, end }: Slot): Span => ({
  from: Date.parse(start),
  until: Date.parse(end),
});

const codes = (concepts: readonly CodeableConcept[] | undefined) =>
  (concepts ?? []).flatMap(({ coding }) =>
    (coding ?? []).map(({ system, code }) => `${system ?? ""}|${code ?? ""}`),
  );

/** The time that taking one more visit would put over what the schedule or a visit there allows. */
function full(slots: readonly Slot[], capacity: number): readonly Span[] {
  const allowed = (slot: Slot) =>
    slot.extension?.find(({ url }) => url === CAPACITY)?.valuePositiveInt ?? 1;
  const spans = slots.map((slot) => spanOf(slot));
  const edges = [...new Set(spans.flatMap(({ from, until }) => [from, until]))].toSorted(
    (a, b) => a - b,
  );
  return edges.slice(0, -1).flatMap((from, index) => {
    const span = { from, until: edges[index + 1] };
    const present = slots.filter((slot) => overlaps(spanOf(slot), span));
    const limit = Math.min(capacity, ...present.map((slot) => allowed(slot)));
    return present.length >= limit ? [span] : [];
  });
}

function freeOn(
  schedule: Schedule,
  service: HealthcareService,
  { parameters, slots, span }: { parameters: Parameters; slots: readonly Slot[]; span: Span },
): readonly Span[] {
  const wanted = new Set(codes(service.type));
  const own = slots.filter(({ schedule: on, serviceType }) => {
    const limits = codes(serviceType);
    return (
      on.reference === `Schedule/${schedule.id}` &&
      (limits.length === 0 || limits.some((code) => wanted.has(code)))
    );
  });
  const extra = own.filter(({ status }) => status === "free").map((slot) => spanOf(slot));
  const busy = own.filter(({ status }) => status.startsWith("busy"));
  const open = joined(shared([...openIn(parameters, span), ...extra], [span]));
  return without(open, full(busy, parameters.capacity))
    .map(({ from, until }) => ({
      from: from + parameters.before * MINUTE_MS,
      until: until - parameters.after * MINUTE_MS,
    }))
    .filter(({ from, until }) => until - from >= parameters.duration * MINUTE_MS);
}

function within(schedules: readonly Schedule[], asked: Span): Span {
  let { from, until } = asked;
  for (const { planningHorizon } of schedules) {
    const start = planningHorizon?.start;
    const end = planningHorizon?.end;
    if (start !== undefined) {
      if (until < Date.parse(start)) refuse("Search range ends before planning horizon starts");
      from = Math.max(from, Date.parse(start));
    }
    if (end !== undefined) {
      if (from > Date.parse(end)) refuse("Search range starts after planning horizon ends");
      until = Math.min(until, Date.parse(end));
    }
  }
  return { from, until };
}

function offers(schedule: Schedule, service: HealthcareService): boolean {
  return (schedule.serviceType ?? []).some(
    (concept) =>
      codes([concept]).includes(
        "https://medplum.com/fhir/CodeSystem/scheduling-service-type|all",
      ) ||
      concept.extension?.some(
        ({ url, valueReference }) =>
          url === REFERENCE && valueReference?.reference === `HealthcareService/${service.id}`,
      ) === true,
  );
}

export async function findOpenings(
  query: URLSearchParams,
  source: FindSource,
): Promise<Bundle<Appointment>> {
  const asked = {
    from: Date.parse(query.get("start") ?? ""),
    until: Date.parse(query.get("end") ?? ""),
  };
  if (!(asked.from < asked.until)) refuse("Invalid search time range");
  if (asked.until - asked.from > 31 * DAY_MS) refuse("Search range cannot exceed 31 days");
  const service = await source.read(query.get("service-type-reference") ?? "");
  if (service.resourceType !== "HealthcareService" || service.active === false) {
    return refuse("HealthcareService is not active");
  }
  const names = query.getAll("schedule");
  const schedules = await Promise.all(
    names.map(async (name) => {
      const schedule = await source.read(name);
      if (schedule.resourceType !== "Schedule" || schedule.active === false) {
        return refuse("Schedule is not active");
      }
      if (!offers(schedule, service)) {
        refuse("Schedule is not schedulable for requested service type");
      }
      const actor = await source.read(schedule.actor.at(0)?.reference ?? "");
      const zone =
        "extension" in actor
          ? actor.extension?.find(({ url }) => url === TIMEZONE)?.valueCode
          : undefined;
      if (zone !== "America/New_York") refuse("No timezone specified");
      return schedule;
    }),
  );
  const ids = schedules.map(({ id }) => id ?? "");
  const slots = await source.slots(ids, asked);
  if (slots.length >= MAX_SLOTS) refuse("Too many slots found in range");
  const ignored = query.get("ignore-appointment");
  const moved = ignored === null ? undefined : await source.read(ignored);
  const released = new Set(
    moved?.resourceType === "Appointment" ? moved.slot?.map(({ reference }) => reference) : [],
  );
  const counted = slots.filter(({ id }) => !released.has(`Slot/${id}`));

  const settings = schedules.map((schedule) => parametersOf(schedule, service));
  const [{ duration, interval }] = settings;
  if (settings.some((other) => other.duration !== duration || other.interval !== interval)) {
    refuse("Scheduling parameters do not match");
  }
  const span = within(schedules, asked);
  const [first, ...others] = schedules.map((schedule, index) =>
    freeOn(schedule, service, { parameters: settings[index], slots: counted, span }),
  );
  let open = first;
  for (const other of others) open = shared(open, other);
  const count = Number(query.get("_count") ?? "20");
  const starts: number[] = [];
  for (const { from, until } of open) {
    let start = onGrid(from, interval);
    while (start + duration * MINUTE_MS <= until && starts.length < count) {
      starts.push(start);
      start = onGrid(start + MINUTE_MS, interval);
    }
  }
  return {
    resourceType: "Bundle",
    type: "searchset",
    entry: starts.map((start) => ({
      resource: {
        resourceType: "Appointment",
        status: "proposed",
        serviceType: service.type,
        start: new Date(start).toISOString(),
        end: new Date(start + duration * MINUTE_MS).toISOString(),
        participant: schedules.map(({ actor }) => ({ actor: actor[0], status: "tentative" })),
      },
    })),
  };
}
