import "server-only";

import type { DayHoursUndoOutcome } from "@/domains/scheduling/contract/day-hours-contracts";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { pastLayer } from "@/domains/scheduling/server/hours-rules";
import type { Hours } from "@/domains/scheduling/server/model";
import { inTurn, startsAt } from "@/domains/scheduling/server/openings";
import {
  closedDates,
  readChanges,
  readVisits,
  referenceType,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import type { Calendar, Changes, Practice } from "@/domains/scheduling/server/practice";
import { toExceptionSlot } from "@/domains/scheduling/server/records/calendar-slots";
import type { StoredException } from "@/domains/scheduling/server/records/calendar-slots";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import type { CommandState } from "@/platform/medplum/command";
import type { FhirReader } from "@/platform/medplum/search";
import type { Transaction } from "@/platform/medplum/transaction";
import { dayEnd, dayStart } from "@/platform/time/practice-clock";
import { addDays } from "@/platform/time/week-calendar";

import type { DayChange } from "./day-change";
import { conflictsFrom, strandedBy } from "./impact";

/* What a change of one day's hours meets: what is already on the calendar, and the room it
   leaves. */

/** Reads what a change can touch: its day, or everything from it on. */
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

/** Why a change cannot stand: it rewrites hours gone by, or strands a visit. Null when it can. */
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
  const conflicts = await conflictsFrom(reader, practice, stranded);
  return { ok: false, code: "schedule_in_use", conflicts };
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
  { added, removed }: Pick<DayChange<StoredException>, "added" | "removed">,
): void {
  for (const { slot } of removed) tx.release(slot);
  for (const exception of added) {
    const slot = toExceptionSlot(exception, { calendar: calendar.id, extras: extras.id });
    tx.create({ ...slot, id: undefined });
  }
}
