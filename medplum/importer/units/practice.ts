import {
  readPractice as readOrganization,
  withRecipients,
} from "@/domains/notifications/server/practice-recipients";
import { readPractice, offeredBy } from "@/domains/scheduling/server/practice";
import { toClosureSlot, toExceptionSlot } from "@/domains/scheduling/server/records/calendar-slots";
import { toConfiguration } from "@/domains/scheduling/server/records/configuration-record";
import { toLocation, toOfficeSchedule } from "@/domains/scheduling/server/records/office-record";
import { addProvider } from "@/domains/scheduling/server/records/provider-record";
import { toHealthcareService } from "@/domains/scheduling/server/records/visit-type-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import { wallTime } from "@/platform/time/practice-clock";

import { legacyId } from "../crosswalk";
import { inSteps } from "../engine";
import type { Step, Unit } from "../engine";
import type { Row } from "../schema";

/* The practice as the settings describe it: its offices, visit types, providers and the days that
   differ from their weekly hours, those already over included. */

export const offices: Unit = {
  name: "offices",
  steps: ({ source, ids }) => {
    const hours = Map.groupBy(source.rows("location_hours"), (row) => row.location_id);
    return [
      (tx) => {
        for (const { id, ...office } of source.rows("scheduling_locations")) {
          const location = toLocation({
            name: office.name,
            requestLocation: office.request_location,
            active: office.active,
            street: office.street,
            city: office.city,
            region: office.region,
            postal: office.postal,
            mapsQuery: office.maps_query,
            version: office.version,
            detailsVersion: office.details_version,
            hours: (hours.get(id) ?? []).map((day) => ({
              weekday: day.weekday,
              openMinute: day.open_minute,
              closeMinute: day.close_minute,
            })),
          });
          const reference = tx.create({ ...location, identifier: [legacyId(id)], id: undefined });
          ids.promise("Location", id, reference);
        }
      },
    ];
  },
};

const isOffered = ({ archived_at: archivedAt }: Row<"appointment_types">) => archivedAt === null;

/** The one row of the practice's own settings. */
function settingsOf(rows: readonly Row<"scheduling_practice">[]): Row<"scheduling_practice"> {
  const [settings] = rows;
  if (rows.length !== 1) throw new MedplumFailure("integrity");
  return settings;
}

export const visitTypes: Unit = {
  name: "visit types",
  steps: ({ source, ids }) => [
    (tx) => {
      const settings = settingsOf(source.rows("scheduling_practice"));
      const types = source.rows("appointment_types");
      const officeIds = source
        .rows("scheduling_locations")
        .map(({ id }) => ids.get("Location", id));
      const services = types.flatMap((type) =>
        officeIds.map((officeId) => {
          const service = toHealthcareService(
            {
              name: type.name,
              description: type.description,
              durationMinutes: type.duration_minutes,
              bufferBeforeMinutes: type.buffer_before_minutes,
              bufferAfterMinutes: type.buffer_after_minutes,
              bookingInterval: settings.booking_interval_minutes,
              active: type.active,
              archived: !isOffered(type),
              version: type.version,
              createdAt: type.created_at,
            },
            { typeId: type.id, officeId },
          );
          const serviceId = tx.create({ ...service, id: undefined });
          return { typeId: type.id, officeId, serviceId, isOffered: isOffered(type) };
        }),
      );
      for (const officeId of officeIds) {
        const here = services.filter(
          (service) => service.officeId === officeId && service.isOffered,
        );
        tx.create({ ...toOfficeSchedule(officeId, here), id: undefined });
      }
      const configuration = toConfiguration({
        bookingInterval: settings.booking_interval_minutes,
        version: settings.version,
        types: types.map(({ id, icon, sort_order: position }) => ({ id, icon, position })),
      });
      tx.create({ ...configuration, id: undefined });
    },
  ],
};

export const providers: Unit = {
  name: "providers",
  steps: async ({ source, reader, ids, now }) => {
    const rows = source.rows("scheduling_providers");
    const practice = rows.length === 0 ? null : await readPractice(reader);
    const hours = Map.groupBy(source.rows("provider_hours"), (row) => row.provider_id);
    const pairs = Map.groupBy(source.rows("appointment_type_providers"), (row) => row.provider_id);
    const gone = new Set(
      source.rows("appointment_types").flatMap((type) => (isOffered(type) ? [] : [type.id])),
    );
    return rows.map(({ id, ...provider }) => (tx) => {
      if (practice === null) return;
      const typeIds = (pairs.get(id) ?? [])
        .map((pair) => pair.appointment_type_id)
        .filter((typeId) => !gone.has(typeId));
      const record = {
        name: provider.name,
        credentials: provider.credentials,
        active: provider.active,
        bookable: provider.bookable,
        position: provider.sort_order,
        createdAt: provider.created_at,
        version: provider.version,
        profileVersion: provider.profile_version,
        hoursVersion: provider.hours_version,
        typesVersion: provider.types_version,
        hours: (hours.get(id) ?? []).map((row) => ({
          id: row.id,
          officeId: ids.get("Location", row.location_id),
          weekday: row.weekday,
          openMinute: row.open_minute,
          closeMinute: row.close_minute,
          validFrom: row.valid_from,
          validTo: row.valid_to,
          followsOffice: row.follows_office,
        })),
        typeIds,
      };
      const reference = addProvider(tx, record, {
        providerKey: id,
        services: offeredBy(practice, typeIds),
        today: wallTime(now.getTime()).date,
      });
      ids.promise("Practitioner", id, reference);
    });
  },
};

/** Single days: extra time, time off and closed offices. */
export const days: Unit = {
  name: "days",
  steps: async ({ source, reader, ids }) => {
    const exceptions = source.rows("provider_time_exceptions");
    const closures = source.rows("location_closures");
    if (exceptions.length + closures.length === 0) return [];
    const practice = await readPractice(reader);
    const here = <Item extends { readonly id: string }>(items: readonly Item[], id: string) => {
      const item = items.find((one) => one.id === id);
      if (item === undefined) throw new MedplumFailure("integrity");
      return item;
    };
    return [
      ...inSteps(exceptions, 200).map((rows): Step => (tx) => {
        for (const { id, ...row } of rows) {
          const provider = here(practice.providers, ids.get("Practitioner", row.provider_id));
          const slot = toExceptionSlot(
            {
              kind: row.kind,
              officeId: row.location_id === null ? null : ids.get("Location", row.location_id),
              reason: row.reason,
              from: Date.parse(row.starts_at),
              until: Date.parse(row.ends_at),
            },
            { calendar: provider.calendar.id, extras: provider.extras.id },
          );
          const reference = tx.create({ ...slot, identifier: [legacyId(id)], id: undefined });
          ids.promise("Slot", id, reference);
        }
      }),
      ...inSteps(closures, 200).map((rows): Step => (tx) => {
        for (const { id, ...row } of rows) {
          const office = here(practice.offices, ids.get("Location", row.location_id));
          const slot = toClosureSlot(office, { date: row.closed_on, note: row.note });
          const reference = tx.create({ ...slot, identifier: [legacyId(id)], id: undefined });
          ids.promise("Slot", id, reference);
        }
      }),
    ];
  },
};

export const recipients: Unit = {
  name: "recipients",
  steps: ({ source, reader }) => {
    const rows = source.rows("notification_recipients");
    if (rows.length === 0) return [];
    return [
      async (tx) => {
        const practice = await readOrganization(reader);
        tx.update(
          practice,
          withRecipients(
            practice,
            rows.map((row) => ({
              id: row.id,
              email: row.email,
              label: row.label,
              active: row.active,
              addedAt: row.created_at,
            })),
          ),
        );
      },
    ];
  },
};
