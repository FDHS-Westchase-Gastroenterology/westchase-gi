import "server-only";

import type {
  NeedsNewTime,
  SchedulingSettingsOutcome,
  SettingsLocation,
  SettingsProvider,
  SettingsType,
} from "@/domains/scheduling/contract/settings-contracts";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { allows } from "@/domains/scheduling/server/hours-rules";
import {
  closedDates,
  hoursOf,
  inNameOrder,
  inOrder,
  readChanges,
  readPractice,
  readVisits,
} from "@/domains/scheduling/server/practice";
import type { Changes, Practice } from "@/domains/scheduling/server/practice";
import type { Office } from "@/domains/scheduling/server/records/office-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import { inStatuses } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import type { VisitType } from "@/domains/scheduling/server/records/visit-type-record";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { overlaps } from "@/platform/time/intervals";
import { dayStart, wallTime } from "@/platform/time/practice-clock";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

import { describe } from "./impact";
import { isTypeUsed } from "./type-changes";

/* Everything the Settings window shows, and the visits that no longer fit what it shows. */

const iso = (instant: number) => new Date(instant).toISOString();
const isMidnight = (instant: number) => wallTime(instant).minute === 0;

function toProvider(
  provider: Provider,
  {
    types,
    changes,
    now,
    today,
  }: {
    readonly types: readonly VisitType[];
    readonly changes: Changes;
    readonly now: number;
    readonly today: string;
  },
): SettingsProvider {
  const { exceptions } = hoursOf(provider, changes);
  const offered = new Set(provider.typeIds);
  return {
    id: provider.id,
    name: provider.name,
    credentials: provider.credentials,
    bookable: provider.bookable,
    version: String(provider.version),
    profileVersion: String(provider.profileVersion),
    hoursVersion: String(provider.hoursVersion),
    typesVersion: String(provider.typesVersion),
    sortOrder: provider.position,
    // The week in force from today and any planned from a later day. What ended is history.
    hours: provider.hours
      .filter(({ validTo }) => validTo === null || validTo >= today)
      .toSorted(
        (a, b) =>
          a.weekday - b.weekday ||
          a.openMinute - b.openMinute ||
          a.validFrom.localeCompare(b.validFrom) ||
          a.id.localeCompare(b.id),
      )
      .map(({ officeId, ...row }) => ({ ...row, locationId: officeId })),
    timeOff: exceptions
      .filter(({ kind, reason, until }) => kind === "unavailable" && reason !== null && until > now)
      .toSorted((a, b) => a.from - b.from || a.id.localeCompare(b.id))
      .map(({ id, from, until, officeId, reason }) => ({
        id,
        startsAt: iso(from),
        endsAt: iso(until),
        locationId: officeId,
        reason,
        allDay: isMidnight(from) && isMidnight(until),
      })),
    typeIds: types.map(({ id }) => id).filter((id) => offered.has(id)),
  };
}

const toType = (type: VisitType, providers: readonly Provider[], used: boolean): SettingsType => ({
  id: type.id,
  name: type.name,
  icon: type.icon,
  description: type.description,
  durationMinutes: type.durationMinutes,
  bufferBeforeMinutes: type.bufferBeforeMinutes,
  bufferAfterMinutes: type.bufferAfterMinutes,
  active: type.active,
  version: String(type.version),
  sortOrder: type.position,
  providerIds: providers.filter(({ typeIds }) => typeIds.includes(type.id)).map(({ id }) => id),
  used,
});

const toLocation = (
  office: Office,
  {
    providers,
    changes,
    today,
  }: {
    readonly providers: readonly Provider[];
    readonly changes: Changes;
    readonly today: string;
  },
): SettingsLocation => ({
  id: office.id,
  name: office.name,
  version: String(office.version),
  detailsVersion: String(office.detailsVersion),
  street: office.street,
  city: office.city,
  region: office.region,
  postal: office.postal,
  mapsQuery: office.mapsQuery,
  requestLocation: office.requestLocation,
  hours: office.hours.toSorted((a, b) => a.weekday - b.weekday),
  closures: changes.closures
    .filter(({ officeId, date }) => officeId === office.id && date >= today)
    .toSorted((a, b) => a.date.localeCompare(b.date))
    .map(({ id, date, note }) => ({ id, closedOn: date, note })),
  providerIds: providers
    .filter(({ hours }) =>
      hours.some(
        ({ officeId, validTo }) => officeId === office.id && (validTo === null || validTo >= today),
      ),
    )
    .map(({ id }) => id),
});

/** Why a visit that is still to come cannot stay where it is, or null when it can. */
function newTimeReason(
  visit: Visit,
  practice: Practice,
  changes: Changes,
): NeedsNewTime["reason"] | null {
  const provider = practice.providers.find(({ id }) => id === visit.providerId);
  const office = practice.offices.find(({ id }) => id === visit.officeId);
  if (provider?.active !== true || office?.active !== true) return null;
  const hours = hoursOf(provider, changes);
  const held = heldBy(visit);
  if (closedDates(changes, office.id).has(practiceDate(new Date(visit.startsAt)))) {
    return "office_closed";
  }
  if (allows(hours, office.id, held)) return null;
  const isAway = hours.exceptions.some(
    ({ kind, reason, officeId, ...span }) =>
      kind === "unavailable" &&
      reason !== null &&
      (officeId === null || officeId === office.id) &&
      overlaps(span, held),
  );
  return isAway ? "time_off" : "outside_hours";
}

async function findNeedsNewTime(
  reader: FhirReader,
  practice: Practice,
  visits: readonly { readonly visit: Visit; readonly reason: NeedsNewTime["reason"] }[],
): Promise<readonly NeedsNewTime[]> {
  const reasons = new Map(visits.map(({ visit, reason }) => [visit.id, reason]));
  const described = await describe(
    reader,
    practice,
    visits.map(({ visit }) => visit),
  );
  return described.map(({ visit, ...shown }) => ({
    ...shown,
    providerId: visit.providerId,
    locationId: visit.officeId,
    reason: reasons.get(visit.id) ?? "outside_hours",
  }));
}

async function assemble(reader: FhirReader, actor: Actor): Promise<SchedulingSettingsOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const practice = await readPractice(reader);
  const types = inOrder(practice.types.filter(({ archived }) => !archived));
  const [changes, visits, used] = await Promise.all([
    readChanges(reader, practice, { from: dayStart(addDays(today, -2)) }),
    readVisits(
      reader,
      { from: now.getTime() },
      { status: inStatuses(["scheduled", "checked_in"]) },
    ),
    Promise.all(types.map(async (type) => isTypeUsed(reader, type))),
  ]);
  const providers = inOrder(practice.providers.filter(({ active }) => active));
  const offices = inNameOrder(practice.offices);
  const stranded = visits.flatMap((visit) => {
    const reason =
      Date.parse(visit.startsAt) > now.getTime() ? newTimeReason(visit, practice, changes) : null;
    return reason === null ? [] : [{ visit, reason }];
  });
  const { configuration } = practice;
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    timeZone: "America/New_York",
    canEdit: actor.role === "admin",
    practice: {
      id: configuration.id,
      bookingIntervalMinutes: configuration.bookingInterval,
      version: String(configuration.version),
    },
    providers: providers.map((provider) =>
      toProvider(provider, { types, changes, now: now.getTime(), today }),
    ),
    retiredProviders: inNameOrder(practice.providers.filter(({ active }) => !active)).map(
      ({ id, name, credentials, profileVersion }) => ({
        id,
        name,
        credentials,
        profileVersion: String(profileVersion),
      }),
    ),
    types: types.map((type, index) => toType(type, providers, used[index])),
    locations: offices
      .filter(({ active }) => active)
      .map((office) => toLocation(office, { providers, changes, today })),
    retiredLocations: offices
      .filter(({ active }) => !active)
      .map(({ id, name, detailsVersion }) => ({
        id,
        name,
        detailsVersion: String(detailsVersion),
      })),
    needsNewTime: await findNeedsNewTime(reader, practice, stranded),
  };
}

/** What the Settings window shows, to any staff member. Only an administrator may change it. */
export const readSchedulingSettings = async (
  actor: Actor,
  reader?: FhirReader,
): Promise<SchedulingSettingsOutcome> =>
  answerRead(actor, {
    action: "schedule.settings",
    reader,
    assemble: async (fhir) => assemble(fhir, actor),
    shows: (answer) =>
      answer.ok && answer.needsNewTime.length > 0 ? { count: answer.needsNewTime.length } : null,
  });
