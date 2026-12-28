import {
  readPractice as readOrganization,
  recipientsOf,
} from "@/domains/notifications/server/practice-recipients";
import type { OfficeDay } from "@/domains/scheduling/server/model";
import { readPractice } from "@/domains/scheduling/server/practice";
import {
  fromClosureSlot,
  fromExceptionSlot,
} from "@/domains/scheduling/server/records/calendar-slots";
import type { JsonObject } from "@/platform/json";
import { idFrom } from "@/platform/medplum/fhir";
import { IDENTIFIER } from "@/platform/medplum/names";
import { isoAt } from "@/platform/time/practice-clock";

import { byId, compare, inOneOrder } from "../compare";
import type { Finding } from "../compare";
import type { Move } from "../engine";

/* The practice as its settings describe it. */

const dayFacts = ({ weekday, openMinute, closeMinute }: OfficeDay) => ({
  weekday,
  openMinute,
  closeMinute,
});

export async function comparePractice({ source, reader, ids }: Move): Promise<readonly Finding[]> {
  const [practice, organization, { matches: slots }] = await Promise.all([
    readPractice(reader),
    readOrganization(reader),
    reader.all("Slot", { identifier: `${IDENTIFIER.legacy}|` }),
  ]);
  const officeHours = Map.groupBy(source.rows("location_hours"), (row) => row.location_id);
  const providerHours = Map.groupBy(source.rows("provider_hours"), (row) => row.provider_id);
  const pairs = Map.groupBy(source.rows("appointment_type_providers"), (row) => row.provider_id);
  const archived = new Set(
    source.rows("appointment_types").flatMap((row) => (row.archived_at === null ? [] : [row.id])),
  );
  const officeOf = new Map(practice.offices.map(({ id, schedule }) => [schedule.id, id]));
  const providerOf = new Map(
    practice.providers.flatMap(({ id, calendar, extras }) => [
      [calendar.id, id],
      [extras.id, id],
    ]),
  );
  const days = slots.map((slot): { readonly id: string; readonly facts: JsonObject } => {
    const scheduleId = idFrom(slot.schedule, "Schedule") ?? "";
    const officeId = officeOf.get(scheduleId);
    if (officeId !== undefined) {
      const closure = fromClosureSlot(slot, officeId);
      return {
        id: slot.id,
        facts: { officeId, date: closure?.date ?? null, note: closure?.note ?? null },
      };
    }
    const exception = fromExceptionSlot(slot);
    return {
      id: slot.id,
      facts: {
        providerId: providerOf.get(scheduleId) ?? null,
        kind: exception?.kind ?? null,
        officeId: exception?.officeId ?? null,
        reason: exception?.reason ?? null,
        from: exception === null ? null : isoAt(exception.from),
        until: exception === null ? null : isoAt(exception.until),
      },
    };
  });

  return [
    compare(
      "offices",
      source.rows("scheduling_locations").map((row) => ({
        former: row.id,
        id: ids.find("Location", row.id),
        facts: {
          name: row.name,
          active: row.active,
          address: [row.street, row.city, row.region, row.postal, row.maps_query],
          requestLocation: row.request_location,
          versions: [row.version, row.details_version],
          hours: inOneOrder(
            (officeHours.get(row.id) ?? []).map((day) =>
              dayFacts({
                weekday: day.weekday,
                openMinute: day.open_minute,
                closeMinute: day.close_minute,
              }),
            ),
          ),
        },
      })),
      byId(practice.offices, (office) => ({
        name: office.name,
        active: office.active,
        address: [office.street, office.city, office.region, office.postal, office.mapsQuery],
        requestLocation: office.requestLocation,
        versions: [office.version, office.detailsVersion],
        hours: inOneOrder(office.hours.map((day) => dayFacts(day))),
      })),
    ),
    compare(
      "visit types",
      source.rows("appointment_types").map((row) => ({
        former: row.id,
        id: row.id,
        facts: {
          name: row.name,
          description: row.description,
          timing: [row.duration_minutes, row.buffer_before_minutes, row.buffer_after_minutes],
          active: row.active,
          archived: row.archived_at !== null,
          icon: row.icon,
          position: row.sort_order,
          version: row.version,
          offices: source.rows("scheduling_locations").length,
        },
      })),
      byId(practice.types, (type) => ({
        name: type.name,
        description: type.description,
        timing: [type.durationMinutes, type.bufferBeforeMinutes, type.bufferAfterMinutes],
        active: type.active,
        archived: type.archived,
        icon: type.icon,
        position: type.position,
        version: type.version,
        offices: type.services.size,
      })),
    ),
    compare(
      "practice settings",
      source.rows("scheduling_practice").map((row) => ({
        former: row.id,
        id: practice.configuration.id,
        facts: { interval: row.booking_interval_minutes, version: row.version },
      })),
      byId([practice.configuration], ({ bookingInterval, version }) => ({
        interval: bookingInterval,
        version,
      })),
    ),
    compare(
      "providers",
      source.rows("scheduling_providers").map((row) => ({
        former: row.id,
        id: ids.find("Practitioner", row.id),
        facts: {
          name: row.name,
          credentials: row.credentials,
          active: row.active,
          bookable: row.bookable,
          position: row.sort_order,
          versions: [row.version, row.profile_version, row.hours_version, row.types_version],
          types: inOneOrder(
            (pairs.get(row.id) ?? [])
              .map((pair) => pair.appointment_type_id)
              .filter((typeId) => !archived.has(typeId)),
          ),
          hours: inOneOrder(
            (providerHours.get(row.id) ?? []).map((day) => ({
              id: day.id,
              officeId: ids.find("Location", day.location_id),
              weekday: day.weekday,
              openMinute: day.open_minute,
              closeMinute: day.close_minute,
              validFrom: day.valid_from,
              validTo: day.valid_to,
              followsOffice: day.follows_office,
            })),
          ),
        },
      })),
      byId(practice.providers, (provider) => ({
        name: provider.name,
        credentials: provider.credentials,
        active: provider.active,
        bookable: provider.bookable,
        position: provider.position,
        versions: [
          provider.version,
          provider.profileVersion,
          provider.hoursVersion,
          provider.typesVersion,
        ],
        types: inOneOrder(provider.typeIds),
        hours: inOneOrder(provider.hours.map((day) => ({ ...day }))),
      })),
    ),
    compare(
      "single days",
      [
        ...source.rows("provider_time_exceptions").map((row) => ({
          former: row.id,
          id: ids.find("Slot", row.id),
          facts: {
            providerId: ids.find("Practitioner", row.provider_id),
            kind: row.kind,
            officeId: ids.find("Location", row.location_id),
            reason: row.reason,
            from: row.starts_at,
            until: row.ends_at,
          },
        })),
        ...source.rows("location_closures").map((row) => ({
          former: row.id,
          id: ids.find("Slot", row.id),
          facts: {
            officeId: ids.find("Location", row.location_id),
            date: row.closed_on,
            note: row.note,
          },
        })),
      ],
      new Map(days.map(({ id, facts }) => [id, facts])),
    ),
    compare(
      "notification recipients",
      source.rows("notification_recipients").map((row) => ({
        former: row.id,
        id: row.id,
        facts: { email: row.email, label: row.label, active: row.active },
      })),
      byId(recipientsOf(organization), ({ email, label, active }) => ({ email, label, active })),
    ),
  ];
}
