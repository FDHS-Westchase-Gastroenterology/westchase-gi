import "server-only";

import { randomUUID } from "node:crypto";

import type { SettingsAdjusted } from "@/domains/scheduling/contract/settings-contracts";
import type { Closure, HoursRow, OfficeRecord } from "@/domains/scheduling/server/model";
import {
  closedDates,
  hoursOf,
  inOrder,
  readChanges,
  readVisits,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import { fromClosureSlot, toClosureSlot } from "@/domains/scheduling/server/records/calendar-slots";
import { toLocation } from "@/domains/scheduling/server/records/office-record";
import type { Office } from "@/domains/scheduling/server/records/office-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { JsonObject } from "@/platform/json";
import { refuse } from "@/platform/medplum/command";
import { idFrom } from "@/platform/medplum/fhir";
import { datesBetween, dayEnd, dayStart } from "@/platform/time/practice-clock";
import { addDays } from "@/platform/time/week-calendar";

import { inUse, preview } from "./change";
import type { Applied, CommandOf, Moved, SettingsState, Settled } from "./change";
import { conflictsFrom, isExpected, strandedBy } from "./impact";
import { applyProvider } from "./provider-changes";
import { currentAt, endedBefore, fittedTo } from "./weekly-hours";

const find = ({ practice }: SettingsState, id: string) =>
  practice.offices.find((office) => office.id === id);

const officeFacts = (office: OfficeRecord, closures: readonly Closure[]): JsonObject => ({
  name: office.name,
  active: office.active,
  street: office.street,
  city: office.city,
  region: office.region,
  postal: office.postal,
  mapsQuery: office.mapsQuery,
  hours: office.hours.map((day) => ({ ...day })),
  closures: closures.map(({ id, date, note }) => ({ id, closedOn: date, note })),
});

function applyOffice(
  { tx }: SettingsState,
  current: Office,
  next: Partial<OfficeRecord>,
  closures: Partial<Record<"added" | "removed", readonly Closure[]>> | null = null,
): Applied {
  const isDetails = closures === null;
  const record: OfficeRecord = {
    ...current,
    ...next,
    version: current.version + 1,
    detailsVersion: current.detailsVersion + (isDetails ? 1 : 0),
  };
  tx.update(current.resource, toLocation(record, current.resource));
  return {
    entity: "location",
    id: current.id,
    about: [`Location/${current.id}`],
    partVersion: isDetails ? record.detailsVersion : record.version,
    version: record.version,
    before: officeFacts(current, closures?.removed ?? []),
    after: officeFacts(record, closures?.added ?? []),
  };
}

/** A provider whose hours an office change moves, and the weekdays it moves them on. */
interface Shift {
  readonly provider: Provider;
  readonly hours: readonly HoursRow[];
  readonly weekdays: readonly number[];
}

const adjustedBy = (shifts: readonly Shift[]): SettingsAdjusted =>
  shifts.map(({ provider, weekdays }) => ({
    providerId: provider.id,
    providerName: provider.name,
    weekdays,
  }));

/** Every provider an office change moves gets a change of their own. */
const moveHours = (state: SettingsState, shifts: readonly Shift[]): readonly Moved[] =>
  shifts.map(({ provider, hours }) => {
    const { version, before, after } = applyProvider(state, provider, { hours }, "hoursVersion");
    return { providerId: provider.id, version, before: before ?? {}, after };
  });

export async function saveOfficeDetails(
  state: SettingsState,
  command: CommandOf<"save_location_details">,
): Promise<Settled> {
  const { reader, practice, now, today } = state;
  const current = find(state, command.id);
  if (current === undefined) return refuse("not_found");
  if (String(current.detailsVersion) !== command.expectedVersion) {
    return refuse("stale_version", current.detailsVersion);
  }
  const { name, street, city, region, postal, mapsQuery, hours: days } = command;
  const shifts = inOrder(practice.providers.filter(({ active }) => active)).flatMap(
    (provider): Shift[] => {
      const { rows, weekdays } = fittedTo(provider.hours, { officeId: current.id, days, today });
      return weekdays.length === 0 ? [] : [{ provider, hours: rows, weekdays }];
    },
  );
  const adjusted = adjustedBy(shifts);
  const from = now.getTime();
  const [changes, visits] =
    shifts.length === 0
      ? [null, []]
      : await Promise.all([
          readChanges(reader, practice, { from: dayStart(addDays(today, -2)) }),
          readVisits(reader, { from }, visitsWith(shifts.map(({ provider }) => provider.id))),
        ]);
  const stranded = shifts.flatMap(({ provider, hours }) => {
    if (changes === null) return [];
    const before = hoursOf(provider, changes);
    return strandedBy(
      visits.filter(({ providerId }) => providerId === provider.id),
      { before, after: { ...before, rows: hours }, from },
    );
  });
  const conflicts = await conflictsFrom(reader, practice, stranded);
  if (command.dryRun) {
    return preview("location", current.id, current.detailsVersion, { conflicts, adjusted });
  }
  if (conflicts.length > 0 && !command.keepBooked) {
    return inUse({ conflicts, adjusted });
  }
  const next = { name, street, city, region, postal, mapsQuery, hours: days };
  return {
    ...applyOffice(state, current, next),
    conflicts,
    adjusted,
    moved: moveHours(state, shifts),
  };
}

export async function setOfficeActive(
  state: SettingsState,
  command: CommandOf<"restore_location" | "retire_location">,
): Promise<Settled> {
  const { reader, practice, now, today } = state;
  const current = find(state, command.id);
  if (current === undefined) return refuse("not_found");
  if (String(current.detailsVersion) !== command.expectedVersion) {
    return refuse("stale_version", current.detailsVersion);
  }
  if (command.kind === "restore_location") return applyOffice(state, current, { active: true });

  const others = practice.offices.filter(({ id, active }) => active && id !== current.id);
  if (current.active && others.length === 0) return refuse("last_location");
  const from = now.getTime();
  const visits = await readVisits(reader, { from }, { location: `Location/${current.id}` });
  const ahead = visits.filter((visit) => isExpected(visit) && Date.parse(visit.endsAt) > from);
  if (ahead.length > 0) {
    return inUse({ conflicts: await conflictsFrom(reader, practice, ahead) });
  }
  // Every provider's hours here end yesterday; their other offices keep theirs.
  const isCurrent = currentAt(current.id, today);
  const shifts = inOrder(practice.providers).flatMap((provider): Shift[] => {
    const ending = provider.hours.filter((row) => isCurrent(row));
    if (ending.length === 0) return [];
    const hours = provider.hours.flatMap((row) =>
      isCurrent(row) ? endedBefore([row], today) : [row],
    );
    const weekdays = [...new Set(ending.map(({ weekday }) => weekday))].toSorted((a, b) => a - b);
    return [{ provider, hours, weekdays }];
  });
  return {
    ...applyOffice(state, current, { active: false }),
    adjusted: adjustedBy(shifts),
    moved: moveHours(state, shifts),
  };
}

/** A closed day never cancels a visit: those it covers are named, to be moved. */
export async function closeOffice(
  state: SettingsState,
  command: CommandOf<"add_location_closure">,
): Promise<Settled> {
  const { reader, tx, practice, today } = state;
  const { closedOn, closedThrough, note } = command;
  const current = find(state, command.id);
  if (current === undefined) return refuse("not_found");
  if (
    closedOn < today ||
    closedThrough > addDays(closedOn, 60) ||
    closedThrough > addDays(today, 1100)
  ) {
    return refuse("invalid_command");
  }
  const range = { from: dayStart(closedOn), until: dayEnd(closedThrough) };
  const closed = closedDates(await readChanges(reader, practice, range), current.id);
  const dates = datesBetween(closedOn, closedThrough).filter((date) => !closed.has(date));
  if (dates.length === 0) return refuse("already_closed");
  const visits = await readVisits(reader, range, { location: `Location/${current.id}` });
  const covered = visits.filter((visit) => {
    const start = Date.parse(visit.startsAt);
    return isExpected(visit) && start >= range.from && start < range.until;
  });
  const conflicts = await conflictsFrom(reader, practice, covered);
  if (command.dryRun) return preview("location", current.id, current.version, { conflicts });
  for (const date of dates) tx.create({ ...toClosureSlot(current, { date, note }), id: undefined });
  const added = dates.map((date) => ({ id: randomUUID(), officeId: current.id, date, note }));
  return { ...applyOffice(state, current, {}, { added }), conflicts };
}

export async function reopenOffice(
  state: SettingsState,
  command: CommandOf<"remove_location_closure">,
): Promise<Settled> {
  const { reader, tx } = state;
  const current = find(state, command.id);
  if (current === undefined) return refuse("not_found");
  const slots = await reader.many("Slot", [...new Set(command.closureIds)]);
  const removed = slots
    .filter((slot) => idFrom(slot.schedule, "Schedule") === current.schedule.id)
    .flatMap((slot) => {
      const closure = fromClosureSlot(slot, current.id);
      return closure === null ? [] : [closure];
    });
  if (removed.length === 0) return refuse("not_found");
  for (const { slot } of removed) tx.release(slot);
  return applyOffice(state, current, {}, { removed });
}
