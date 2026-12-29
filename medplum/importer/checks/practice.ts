import {
  readPractice as readOrganization,
  recipientsOf,
} from "@/domains/notifications/server/practice-recipients";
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
  const officeCount = source.rows("scheduling_locations").length;
  const officeOf = new Map(practice.offices.map(({ id, schedule }) => [schedule.id, id]));
  const providerOf = new Map(
    practice.providers.flatMap(({ id, calendar, extras }) => [
      [calendar.id, id],
      [extras.id, id],
    ]),
  );
  const days = new Map<string, JsonObject>(
    slots.map((slot) => {
      const scheduleId = idFrom(slot.schedule, "Schedule") ?? "";
      const officeId = officeOf.get(scheduleId);
      if (officeId !== undefined) {
        const closure = fromClosureSlot(slot, officeId);
        return [slot.id, { officeId, date: closure?.date ?? null, note: closure?.note ?? null }];
      }
      const exception = fromExceptionSlot(slot);
      return [
        slot.id,
        {
          providerId: providerOf.get(scheduleId) ?? null,
          kind: exception?.kind ?? null,
          officeId: exception?.officeId ?? null,
          reason: exception?.reason ?? null,
          from: exception === null ? null : isoAt(exception.from),
          until: exception === null ? null : isoAt(exception.until),
        },
      ];
    }),
  );

  return [
    compare(
      "offices",
      source.rows("scheduling_locations").map((r) => ({
        former: r.id,
        id: ids.find("Location", r.id),
        facts: {
          name: r.name,
          active: r.active,
          address: [r.street, r.city, r.region, r.postal, r.maps_query],
          requestLocation: r.request_location,
          versions: [r.version, r.details_version],
          hours: inOneOrder(
            (officeHours.get(r.id) ?? []).map((d) => [d.weekday, d.open_minute, d.close_minute]),
          ),
        },
      })),
      byId(practice.offices, (o) => ({
        name: o.name,
        active: o.active,
        address: [o.street, o.city, o.region, o.postal, o.mapsQuery],
        requestLocation: o.requestLocation,
        versions: [o.version, o.detailsVersion],
        hours: inOneOrder(o.hours.map((d) => [d.weekday, d.openMinute, d.closeMinute])),
      })),
    ),
    compare(
      "visit types",
      source.rows("appointment_types").map((r) => ({
        former: r.id,
        id: r.id,
        facts: {
          name: r.name,
          description: r.description,
          timing: [r.duration_minutes, r.buffer_before_minutes, r.buffer_after_minutes],
          active: r.active,
          archived: r.archived_at !== null,
          icon: r.icon,
          position: r.sort_order,
          version: r.version,
          offices: officeCount,
        },
      })),
      byId(practice.types, (t) => ({
        name: t.name,
        description: t.description,
        timing: [t.durationMinutes, t.bufferBeforeMinutes, t.bufferAfterMinutes],
        active: t.active,
        archived: t.archived,
        icon: t.icon,
        position: t.position,
        version: t.version,
        offices: t.services.size,
      })),
    ),
    compare(
      "practice settings",
      source.rows("scheduling_practice").map((row) => ({
        former: row.id,
        id: practice.configuration.id,
        facts: { interval: row.booking_interval_minutes, version: row.version },
      })),
      byId([practice.configuration], ({ bookingInterval: interval, version }) => ({
        interval,
        version,
      })),
    ),
    compare(
      "providers",
      source.rows("scheduling_providers").map((r) => ({
        former: r.id,
        id: ids.find("Practitioner", r.id),
        facts: {
          name: r.name,
          credentials: r.credentials,
          active: r.active,
          bookable: r.bookable,
          position: r.sort_order,
          versions: [r.version, r.profile_version, r.hours_version, r.types_version],
          types: inOneOrder(
            (pairs.get(r.id) ?? [])
              .map((pair) => pair.appointment_type_id)
              .filter((typeId) => !archived.has(typeId)),
          ),
          hours: inOneOrder(
            (providerHours.get(r.id) ?? []).map((d) => [
              d.id,
              ids.find("Location", d.location_id),
              d.weekday,
              d.open_minute,
              d.close_minute,
              d.valid_from,
              d.valid_to,
              d.follows_office,
            ]),
          ),
        },
      })),
      byId(practice.providers, (p) => ({
        name: p.name,
        credentials: p.credentials,
        active: p.active,
        bookable: p.bookable,
        position: p.position,
        versions: [p.version, p.profileVersion, p.hoursVersion, p.typesVersion],
        types: inOneOrder(p.typeIds),
        hours: inOneOrder(
          p.hours.map((d) => [
            d.id,
            d.officeId,
            d.weekday,
            d.openMinute,
            d.closeMinute,
            d.validFrom,
            d.validTo,
            d.followsOffice,
          ]),
        ),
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
      days,
    ),
    compare(
      "notification recipients",
      source.rows("notification_recipients").map(({ id, email, label, active }) => ({
        former: id,
        id,
        facts: { email, label, active },
      })),
      byId(recipientsOf(organization), ({ email, label, active }) => ({ email, label, active })),
    ),
  ];
}
