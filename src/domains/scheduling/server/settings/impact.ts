import "server-only";

import type { DayHoursUndoOutcome } from "@/domains/scheduling/contract/day-hours-contracts";
import type { SettingsConflict } from "@/domains/scheduling/contract/settings-contracts";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { allows, pastLayer } from "@/domains/scheduling/server/hours-rules";
import type { Exception, Hours } from "@/domains/scheduling/server/model";
import { inTurn, startsAt } from "@/domains/scheduling/server/openings";
import {
  closedDates,
  known,
  listNameOf,
  readChanges,
  readPatientNames,
  readVisits,
  referenceType,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import type { Calendar, Changes, Practice } from "@/domains/scheduling/server/practice";
import { toExceptionSlot } from "@/domains/scheduling/server/records/calendar-slots";
import type { StoredException } from "@/domains/scheduling/server/records/calendar-slots";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { Visit, VisitStatus } from "@/domains/scheduling/server/records/visit-record";
import type { CommandState } from "@/platform/medplum/command";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import type { Transaction } from "@/platform/medplum/transaction";
import { dayEnd, dayStart } from "@/platform/time/practice-clock";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

/* What a change of hours, time off or closed days means for visits already booked. The same rules
   answer a preview, a refusal, Undo, day-hours changes, and the list of visits needing a new time. */

const EXPECTED = ["scheduled", "checked_in"] as const satisfies readonly VisitStatus[];
const KEPT = [...EXPECTED, "completed"] as const satisfies readonly VisitStatus[];

export const isExpected = ({ status }: Pick<Visit, "status">) =>
  EXPECTED.some((expected) => expected === status);

export const isKept = ({ status }: Pick<Visit, "status">) => KEPT.some((kept) => kept === status);

export const strandedBy = (
  visits: readonly Visit[],
  { before, after, from }: { readonly before: Hours; readonly after: Hours; readonly from: number },
): readonly Visit[] =>
  visits.filter(
    (visit) =>
      isKept(visit) &&
      Date.parse(visit.startsAt) >= from &&
      allows(before, visit.officeId, heldBy(visit)) &&
      !allows(after, visit.officeId, heldBy(visit)),
  );

export async function describe(
  reader: FhirReader,
  { offices, providers, types }: Practice,
  visits: readonly Visit[],
): Promise<readonly (Required<SettingsConflict> & { readonly visit: Visit })[]> {
  if (visits.length === 0) return [];
  const names = await readPatientNames(reader, visits);
  return visits
    .toSorted((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id))
    .map((visit) => {
      const patientName = names.get(visit.patientId);
      if (patientName === undefined) throw new MedplumFailure("integrity");
      const type = known(types, visit.typeId);
      return {
        id: visit.id,
        version: String(visit.version),
        startsAt: visit.startsAt,
        endsAt: visit.endsAt,
        date: practiceDate(new Date(visit.startsAt)),
        appointmentType: type.name,
        appointmentTypeIcon: type.icon,
        locationName: known(offices, visit.officeId).name,
        providerName: known(providers, visit.providerId).name,
        patientName,
        patientListName: listNameOf(patientName),
        visit,
      };
    });
}

export const conflictsFrom = async (
  reader: FhirReader,
  practice: Practice,
  visits: readonly Visit[],
): Promise<readonly SettingsConflict[]> =>
  (await describe(reader, practice, visits)).map(({ visit: _visit, ...conflict }) => conflict);

/** Upcoming expected visits after `from` matching `params`, described as conflicts when non-empty. */
export async function futureConflicts(
  reader: FhirReader,
  practice: Practice,
  from: number,
  params: SearchParams,
): Promise<readonly SettingsConflict[]> {
  const visits = await readVisits(reader, { from }, params);
  const ahead = visits.filter((visit) => isExpected(visit) && Date.parse(visit.endsAt) > from);
  return ahead.length === 0 ? [] : conflictsFrom(reader, practice, ahead);
}

/** Reads what a day-hours change can touch: its day, or everything from it on. */
export async function readAround(
  reader: FhirReader,
  practice: Practice,
  {
    date,
    providerId,
    isWeekly,
  }: { readonly date: string; readonly providerId: string; readonly isWeekly: boolean },
): Promise<{ readonly changes: Changes; readonly visits: Calendar["visits"] }> {
  const until = isWeekly ? {} : { until: dayEnd(addDays(date, 2)) };
  const [changes, visits] = await Promise.all([
    readChanges(reader, practice, { from: dayStart(addDays(date, -2)), ...until }),
    readVisits(reader, { from: dayStart(date), ...until }, visitsWith([providerId])),
  ]);
  return { changes, visits };
}

/** Why a day-hours change cannot stand: it rewrites hours gone by, or strands a visit. */
export async function impactOf(
  { reader, practice, now }: Pick<CommandState, "now" | "reader"> & { readonly practice: Practice },
  {
    before,
    next,
    visits,
    date,
  }: {
    readonly before: Hours;
    readonly next: Hours;
    readonly visits: readonly Visit[];
    readonly date: string;
  },
): Promise<Extract<DayHoursUndoOutcome, { readonly ok: false }> | null> {
  const officeIds = practice.offices.map(({ id }) => id);
  const past = (hours: Hours) =>
    JSON.stringify(pastLayer(hours, officeIds, { date, now: now.getTime() }));
  if (past(before) !== past(next)) return { ok: false, code: "hours_in_past" };
  const stranded = strandedBy(visits, { before, after: next, from: dayStart(date) });
  if (stranded.length === 0) return null;
  return {
    ok: false,
    code: "schedule_in_use",
    conflicts: await conflictsFrom(reader, practice, stranded),
  };
}

/** How many visits a day has room for under some hours. */
export function countOpen(
  { configuration, offices, types }: Practice,
  provider: Provider,
  {
    hours,
    changes,
    visits,
    date,
    now,
  }: {
    readonly hours: Hours;
    readonly changes: Changes;
    readonly visits: readonly Visit[];
    readonly date: string;
    readonly now: Date;
  },
): number {
  const offered = new Set(provider.typeIds);
  const type = referenceType(types.filter(({ id }) => offered.has(id)));
  if (type === null) return 0;
  const held = visits.map((visit) => heldBy(visit));
  const { bookingInterval } = configuration;
  const openings = offices
    .filter(({ active }) => active)
    .flatMap(({ id: officeId }) =>
      startsAt({ hours, officeId, closed: closedDates(changes, officeId), held }, type, {
        dates: [date],
        step: bookingInterval,
        now: now.getTime(),
      }).map((start) => ({ officeId, startsAt: start })),
    );
  return inTurn(openings, type, bookingInterval).length;
}

/** Puts one-off hours on a provider's calendar and takes others off. */
export function saveExceptions(
  tx: Transaction,
  { calendar, extras }: Provider,
  {
    added,
    removed,
  }: { readonly added: readonly Exception[]; readonly removed: readonly StoredException[] },
): void {
  for (const { slot } of removed) tx.release(slot);
  for (const exception of added) {
    tx.create({
      ...toExceptionSlot(exception, { calendar: calendar.id, extras: extras.id }),
      id: undefined,
    });
  }
}
