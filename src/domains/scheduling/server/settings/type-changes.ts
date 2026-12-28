import "server-only";

import { randomUUID } from "node:crypto";

import type { VisitTypeRecord } from "@/domains/scheduling/server/model";
import { inOrder, servicesOf } from "@/domains/scheduling/server/practice";
import { toConfiguration } from "@/domains/scheduling/server/records/configuration-record";
import type { Configuration } from "@/domains/scheduling/server/records/configuration-record";
import { toOfficeSchedule } from "@/domains/scheduling/server/records/office-record";
import { saveProvider } from "@/domains/scheduling/server/records/provider-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import { serviceCode } from "@/domains/scheduling/server/records/scheduling-parameters";
import type { Service } from "@/domains/scheduling/server/records/scheduling-parameters";
import { toHealthcareService } from "@/domains/scheduling/server/records/visit-type-record";
import type { VisitType } from "@/domains/scheduling/server/records/visit-type-record";
import type { JsonObject } from "@/platform/json";
import { refuse } from "@/platform/medplum/command";
import { SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

import type { Applied, CommandOf, SettingsState, Settled } from "./change";

const isLive = ({ archived }: Pick<VisitTypeRecord, "archived">) => !archived;

const typeFacts = (
  type: VisitTypeRecord,
  details: { readonly providerIds?: readonly string[]; readonly order?: readonly string[] },
): JsonObject => ({
  name: type.name,
  description: type.description,
  icon: type.icon,
  active: type.active,
  archived: type.archived,
  durationMinutes: type.durationMinutes,
  bufferBeforeMinutes: type.bufferBeforeMinutes,
  bufferAfterMinutes: type.bufferAfterMinutes,
  ...details,
});

/** Whether any visit was ever booked as a type. */
export async function isTypeUsed(reader: FhirReader, type: VisitType): Promise<boolean> {
  const { matches } = await reader.some(
    "Appointment",
    {
      "service-type": [...type.services.keys()]
        .map((officeId) => token(SYSTEM.service, serviceCode({ typeId: type.id, officeId })))
        .join(","),
    },
    { count: 1 },
  );
  return matches.length > 0;
}

/** Writes a type's services at every office. */
function saveServices(
  { tx, practice }: SettingsState,
  current: VisitType,
  next: VisitTypeRecord,
  bookingInterval = practice.configuration.bookingInterval,
): void {
  for (const [officeId, service] of current.services) {
    tx.update(
      service,
      toHealthcareService({ ...next, bookingInterval }, { typeId: current.id, officeId }, service),
    );
  }
}

function saveConfiguration(
  { tx, practice: { configuration } }: SettingsState,
  next: Partial<Configuration>,
): void {
  tx.update(
    configuration.resource,
    toConfiguration({ ...configuration, ...next }, configuration.resource),
  );
}

/** Writes what every office takes: each live type's service there. */
function saveOffices(
  { tx, practice: { offices } }: SettingsState,
  services: readonly Service[],
): void {
  for (const { id, schedule } of offices) {
    const own = services.filter(({ officeId }) => officeId === id);
    tx.update(schedule, toOfficeSchedule(id, own, schedule));
  }
}

/** Gives providers a type or takes it from them. */
function saveLinks(
  { tx, today }: SettingsState,
  typeId: string,
  { providers, services }: { providers: readonly Provider[]; services: readonly Service[] },
  isTheirs: (provider: Provider) => boolean,
): void {
  for (const provider of providers) {
    if (provider.typeIds.includes(typeId) === isTheirs(provider)) continue;
    const others = provider.typeIds.filter((id) => id !== typeId);
    const typeIds = isTheirs(provider) ? [...others, typeId] : others;
    const offered = new Set(typeIds);
    saveProvider(
      tx,
      provider,
      { ...provider, typeIds, typesVersion: provider.typesVersion + 1 },
      { services: services.filter((service) => offered.has(service.typeId)), today },
    );
  }
}

const providersOf = ({ practice }: SettingsState, typeId: string) =>
  practice.providers.filter(({ typeIds }) => typeIds.includes(typeId)).map(({ id }) => id);

const applied = (
  current: VisitType,
  next: VisitTypeRecord,
  facts: { readonly before: JsonObject; readonly after: JsonObject },
): Applied => ({
  entity: "appointment_type",
  id: current.id,
  about: [...current.services.values()].map(({ id }) => `HealthcareService/${id}`),
  partVersion: next.version,
  version: next.version,
  ...facts,
});

function find(
  { practice }: SettingsState,
  { id, expectedVersion }: { readonly id: string | null; readonly expectedVersion: string | null },
) {
  const current = practice.types.filter(isLive).find((type) => type.id === id);
  if (current === undefined) return refuse("not_found");
  return String(current.version) === expectedVersion
    ? current
    : refuse("stale_version", current.version);
}

export function saveType(
  state: SettingsState,
  command: CommandOf<"save_appointment_type">,
): Settled {
  const { tx, practice, now } = state;
  const { name, description, icon, durationMinutes, bufferBeforeMinutes, bufferAfterMinutes } =
    command;
  const fields = {
    name,
    description,
    icon,
    durationMinutes,
    bufferBeforeMinutes,
    bufferAfterMinutes,
  };
  const providerIds = [...new Set(command.providerIds)];
  const { providers, configuration } = practice;
  const isTheirs = ({ id }: Provider) => providerIds.includes(id);
  if (providers.filter(isTheirs).length !== providerIds.length) return refuse("not_found");
  const live = practice.types.filter(isLive);

  if (command.id !== null) {
    const current = find(state, command);
    if ("refuse" in current) return current;
    const next = { ...current, ...fields, version: current.version + 1 };
    const before = typeFacts(current, { providerIds: providersOf(state, current.id) });
    saveServices(state, current, next);
    if (icon !== current.icon) {
      saveConfiguration(state, {
        types: configuration.types.map((type) =>
          type.id === current.id ? { ...type, icon } : type,
        ),
      });
    }
    saveLinks(state, current.id, { providers, services: servicesOf(live) }, isTheirs);
    return applied(current, next, { before, after: typeFacts(next, { providerIds }) });
  }

  const typeId = randomUUID();
  const type: VisitTypeRecord = {
    ...fields,
    position: Math.max(0, ...configuration.types.map(({ position }) => position)) + 1,
    active: true,
    archived: false,
    version: 1,
    createdAt: now.toISOString(),
  };
  const { bookingInterval } = configuration;
  const added = practice.offices.map(({ id: officeId }): Service => {
    const service = toHealthcareService({ ...type, bookingInterval }, { typeId, officeId });
    return { typeId, officeId, serviceId: tx.create({ ...service, id: undefined }) };
  });
  const services = [...servicesOf(live), ...added];
  saveConfiguration(state, {
    types: [...configuration.types, { id: typeId, icon, position: type.position }],
  });
  saveOffices(state, services);
  saveLinks(state, typeId, { providers, services }, isTheirs);
  return {
    entity: "appointment_type",
    id: typeId,
    about: added.map(({ serviceId }) => serviceId),
    partVersion: type.version,
    version: type.version,
    before: null,
    after: typeFacts(type, { providerIds }),
  };
}

/** Puts a type in another place of the booking order, counted from 1; the others close up. */
export function moveType(
  state: SettingsState,
  command: CommandOf<"reorder_appointment_types">,
): Settled {
  const { configuration, types } = state.practice;
  const current = find(state, command);
  if ("refuse" in current) return current;
  const order = inOrder(types.filter(isLive)).map(({ id }) => id);
  if (command.position > order.length) return refuse("invalid_command");
  const moved = order.filter((id) => id !== current.id);
  moved.splice(command.position - 1, 0, current.id);
  const next = { ...current, version: current.version + 1, position: command.position };
  saveServices(state, current, next);
  saveConfiguration(state, {
    types: configuration.types.map((type) => {
      const place = moved.indexOf(type.id);
      return place === -1 ? type : { ...type, position: place + 1 };
    }),
  });
  return applied(current, next, {
    before: typeFacts(current, { order }),
    after: typeFacts(next, { order: moved }),
  });
}

/** Off hides a type from booking; visits already booked keep it. */
export function setTypeActive(
  state: SettingsState,
  command: CommandOf<"set_appointment_type_active">,
): Settled {
  const current = find(state, command);
  if ("refuse" in current) return current;
  const next = { ...current, active: command.active, version: current.version + 1 };
  saveServices(state, current, next);
  return applied(current, next, { before: typeFacts(current, {}), after: typeFacts(next, {}) });
}

/** Only a type no visit has used can go. Its record stays, for the changes that mention it. */
export async function deleteType(
  state: SettingsState,
  command: CommandOf<"delete_appointment_type">,
): Promise<Settled> {
  const { reader, practice } = state;
  const current = find(state, command);
  if ("refuse" in current) return current;
  if (await isTypeUsed(reader, current)) return refuse("type_in_use");
  const next = { ...current, active: false, archived: true, version: current.version + 1 };
  const before = typeFacts(current, { providerIds: providersOf(state, current.id) });
  const services = servicesOf(practice.types.filter((type) => isLive(type) && type !== current));
  saveServices(state, current, next);
  saveOffices(state, services);
  saveLinks(state, current.id, { providers: practice.providers, services }, () => false);
  return applied(current, next, { before, after: typeFacts(next, { providerIds: [] }) });
}

/** How far apart bookings start, on the practice and on every service Medplum searches. */
export function setBookingInterval(
  state: SettingsState,
  command: CommandOf<"set_booking_interval">,
): Settled {
  const { configuration, types } = state.practice;
  if (command.id !== configuration.id) return refuse("not_found");
  if (String(configuration.version) !== command.expectedVersion) {
    return refuse("stale_version", configuration.version);
  }
  const version = configuration.version + 1;
  saveConfiguration(state, { bookingInterval: command.minutes, version });
  for (const type of types.filter(isLive)) saveServices(state, type, type, command.minutes);
  return {
    entity: "practice",
    id: configuration.id,
    about: [`Basic/${configuration.id}`],
    partVersion: version,
    version,
    before: { bookingIntervalMinutes: configuration.bookingInterval },
    after: { bookingIntervalMinutes: command.minutes },
  };
}
