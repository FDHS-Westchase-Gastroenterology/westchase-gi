import "server-only";

import { randomUUID } from "node:crypto";

import type { ProviderRecord } from "@/domains/scheduling/server/model";
import {
  hoursOf,
  offeredBy,
  readChanges,
  readVisits,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import {
  fromExceptionSlot,
  toExceptionSlot,
} from "@/domains/scheduling/server/records/calendar-slots";
import { addProvider, saveProvider } from "@/domains/scheduling/server/records/provider-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import { refuse } from "@/platform/medplum/command";
import { idFrom } from "@/platform/medplum/fhir";
import { dayEnd, dayStart, instantAt } from "@/platform/time/practice-clock";
import { addDays } from "@/platform/time/week-calendar";

import { inUse, preview, providerFacts } from "./change";
import type { Applied, CommandOf, SettingsState, Settled } from "./change";
import { conflictsFrom, isExpected, strandedBy } from "./impact";
import { resolvedWeek, weekRefusal, withWeekFrom } from "./weekly-hours";

const find = ({ providers }: Practice, id: string) =>
  providers.find((provider) => provider.id === id);

type Part = "hoursVersion" | "profileVersion" | "typesVersion" | "version";

/** Writes a provider's next state and says what changed. */
export function applyProvider(
  { tx, practice, today }: SettingsState,
  current: Provider,
  next: Partial<ProviderRecord>,
  part: Part,
  exceptions: Partial<Record<"added" | "removed", Parameters<typeof providerFacts>[1]>> = {},
): Applied {
  const record: ProviderRecord = {
    ...current,
    ...next,
    version: current.version + 1,
    ...(part === "version" ? {} : { [part]: current[part] + 1 }),
  };
  saveProvider(tx, current, record, { services: offeredBy(practice, record.typeIds), today });
  return {
    entity: "provider",
    id: current.id,
    about: [`Practitioner/${current.id}`],
    partVersion: record[part],
    version: record.version,
    before: providerFacts(current, exceptions.removed),
    after: providerFacts(record, exceptions.added),
  };
}

export function addNewProvider(
  { tx, practice, now, today }: SettingsState,
  { name, credentials, hours }: CommandOf<"add_provider">,
): Settled {
  const week = resolvedWeek(practice.offices, hours);
  if (week === null) return refuse("invalid_command");
  const refusal = weekRefusal(practice.offices, week);
  if (refusal !== null) return refuse(refusal);
  const types = practice.types.filter(({ archived }) => !archived);
  const record: ProviderRecord = {
    name,
    credentials,
    active: true,
    bookable: true,
    position: Math.max(0, ...practice.providers.map(({ position }) => position)) + 1,
    createdAt: now.toISOString(),
    version: 1,
    profileVersion: 1,
    hoursVersion: 1,
    typesVersion: 1,
    hours: withWeekFrom([], week, today),
    typeIds: types.map(({ id }) => id),
  };
  const id = addProvider(tx, record, {
    providerKey: randomUUID(),
    services: offeredBy(practice, record.typeIds),
    today,
  });
  return {
    entity: "provider",
    id,
    about: [id],
    partVersion: record.profileVersion,
    version: record.version,
    before: null,
    after: providerFacts(record),
  };
}

export function setProfile(
  state: SettingsState,
  command: CommandOf<"set_provider_profile">,
): Settled {
  const current = find(state.practice, command.id);
  if (current === undefined) return refuse("not_found");
  if (String(current.profileVersion) !== command.expectedVersion) {
    return refuse("stale_version", current.profileVersion);
  }
  // Turning bookability off keeps every visit.
  const { name, credentials, bookable } = command;
  return applyProvider(state, current, { name, credentials, bookable }, "profileVersion");
}

/** A retired provider keeps their hours, time off and types, so a return puts them back. */
export async function setProviderActive(
  state: SettingsState,
  command: CommandOf<"restore_provider" | "retire_provider">,
): Promise<Settled> {
  const { reader, practice, now } = state;
  const current = find(practice, command.id);
  if (current === undefined) return refuse("not_found");
  if (String(current.profileVersion) !== command.expectedVersion) {
    return refuse("stale_version", current.profileVersion);
  }
  if (command.kind === "retire_provider") {
    const from = now.getTime();
    const visits = await readVisits(reader, { from }, visitsWith([current.id]));
    const ahead = visits.filter((visit) => isExpected(visit) && Date.parse(visit.endsAt) > from);
    if (ahead.length > 0) {
      return inUse({ conflicts: await conflictsFrom(reader, practice, ahead) });
    }
  }
  const active = command.kind === "restore_provider";
  return applyProvider(state, current, { active }, "profileVersion");
}

export async function setWeeklyHours(
  state: SettingsState,
  command: CommandOf<"set_provider_weekly_hours">,
): Promise<Settled> {
  const { reader, practice, now, today } = state;
  const { startsOn } = command;
  const current = find(practice, command.id);
  if (current === undefined) return refuse("not_found");
  const week = resolvedWeek(practice.offices, command.hours);
  if (week === null || startsOn < today || startsOn > addDays(today, 366)) {
    return refuse("invalid_command");
  }
  if (String(current.hoursVersion) !== command.expectedVersion)
    return refuse("stale_version", current.hoursVersion);
  const refusal = weekRefusal(practice.offices, week);
  if (refusal !== null) return refuse(refusal);

  const hours = withWeekFrom(current.hours, week, startsOn);
  const from = Math.max(now.getTime(), dayStart(startsOn));
  const [changes, visits] = await Promise.all([
    // What a visit keeps clear before it can begin on the day before.
    readChanges(reader, practice, { from: dayStart(addDays(startsOn, -2)) }),
    readVisits(reader, { from }, visitsWith([current.id])),
  ]);
  const before = hoursOf(current, changes);
  const conflicts = await conflictsFrom(
    reader,
    practice,
    strandedBy(visits, { before, after: { ...before, rows: hours }, from }),
  );
  if (command.dryRun) return preview("provider", current.id, current.hoursVersion, { conflicts });
  if (conflicts.length > 0 && !command.keepBooked) return inUse({ conflicts });
  return { ...applyProvider(state, current, { hours }, "hoursVersion"), conflicts };
}

/** Time off never cancels a visit: those it covers are named, to be moved. */
export async function addTimeOff(
  state: SettingsState,
  command: CommandOf<"add_time_off">,
): Promise<Settled> {
  const { reader, tx, practice, today } = state;
  const { startsOn, endsOn, startMinute, endMinute, reason } = command;
  const current = find(practice, command.id);
  if (current === undefined) return refuse("not_found");
  if (startsOn < today || endsOn > addDays(startsOn, 366)) return refuse("invalid_command");
  const span = {
    from: startMinute === null ? dayStart(startsOn) : instantAt(startsOn, startMinute),
    until: endMinute === null ? dayEnd(endsOn) : instantAt(startsOn, endMinute),
  };
  const visits = await readVisits(reader, span, visitsWith([current.id]));
  const covered = visits.filter(
    (visit) =>
      isExpected(visit) &&
      Date.parse(visit.startsAt) < span.until &&
      Date.parse(visit.endsAt) > span.from,
  );
  const conflicts = await conflictsFrom(reader, practice, covered);
  if (command.dryRun) return preview("provider", current.id, current.version, { conflicts });
  const exception = { kind: "unavailable", officeId: null, reason, ...span } as const;
  const slot = toExceptionSlot(exception, {
    calendar: current.calendar.id,
    extras: current.extras.id,
  });
  tx.create({ ...slot, id: undefined });
  const added = [{ ...exception, id: randomUUID() }];
  return { ...applyProvider(state, current, {}, "version", { added }), conflicts };
}

export async function removeTimeOff(
  state: SettingsState,
  command: CommandOf<"remove_time_off">,
): Promise<Settled> {
  const { reader, tx, practice } = state;
  const current = find(practice, command.id);
  if (current === undefined) return refuse("not_found");
  const slot = await reader.read("Slot", command.timeOffId);
  if (slot === null || idFrom(slot.schedule, "Schedule") !== current.calendar.id) {
    return refuse("not_found");
  }
  const exception = fromExceptionSlot(slot);
  if (typeof exception?.reason !== "string") return refuse("not_found");
  tx.release(slot);
  return applyProvider(state, current, {}, "version", { removed: [exception] });
}

export function setProviderTypes(
  state: SettingsState,
  command: CommandOf<"set_provider_types">,
): Settled {
  const { practice } = state;
  const current = find(practice, command.id);
  if (current === undefined) return refuse("not_found");
  if (String(current.typesVersion) !== command.expectedVersion)
    return refuse("stale_version", current.typesVersion);
  const offered = new Set(command.typeIds);
  const live = practice.types.filter(({ id, archived }) => !archived && offered.has(id));
  if (live.length !== offered.size) return refuse("not_found");
  return applyProvider(state, current, { typeIds: [...offered] }, "typesVersion");
}
