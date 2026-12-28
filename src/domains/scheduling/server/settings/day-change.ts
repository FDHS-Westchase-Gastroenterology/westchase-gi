import { randomUUID } from "node:crypto";

import type { DayHoursCommandInput } from "@/domains/scheduling/contract/day-hours-contracts";
import { rowsOn, windowOn } from "@/domains/scheduling/server/hours-rules";
import type { Exception, Hours } from "@/domains/scheduling/server/model";
import type { HoursRow } from "@/domains/scheduling/server/records/provider-record";
import { holds, joined, overlaps, without } from "@/platform/time/intervals";
import { daySpan, weekdayOf } from "@/platform/time/practice-clock";

import { endedBefore } from "./weekly-hours";

/* What setting one day's hours does to the weekly windows and to the one-off hours around it. */

type DayHoursCommand = DayHoursCommandInput["command"];

export interface DayChange<Known extends Exception = Exception> {
  readonly rows: readonly HoursRow[];
  readonly added: readonly Exception[];
  readonly removed: readonly Known[];
}

const added = (exception: Omit<Exception, "id">): Exception => ({
  ...exception,
  id: randomUUID(),
});

/** The weekday's windows from a date on. */
function weekdayFrom(
  rows: readonly HoursRow[],
  { date, windows }: Pick<DayHoursCommand, "date" | "windows">,
): readonly HoursRow[] {
  const weekday = weekdayOf(date);
  return [
    ...rows.filter((row) => row.weekday !== weekday),
    ...endedBefore(
      rows.filter((row) => row.weekday === weekday),
      date,
    ),
    ...windows.map(({ locationId, openMinute, closeMinute }) => ({
      id: randomUUID(),
      officeId: locationId,
      weekday,
      openMinute,
      closeMinute,
      validFrom: date,
      validTo: null,
      followsOffice: false,
    })),
  ];
}

/** The one-off hours that turn a day's weekly windows into the ones asked for. */
function forDay(
  rows: readonly HoursRow[],
  { date, windows }: Pick<DayHoursCommand, "date" | "windows">,
): readonly Exception[] {
  const weekly = rowsOn(rows, date).map((row) => ({
    officeId: row.officeId,
    span: windowOn(date, row),
  }));
  const wanted = windows.map((window) => ({
    officeId: window.locationId,
    span: windowOn(date, window),
  }));
  const at = (places: typeof weekly, officeId: string) =>
    places.filter((place) => place.officeId === officeId).map(({ span }) => span);
  return [
    // A window no single weekly window holds is added whole, so a visit inside it can be booked.
    ...wanted
      .filter(({ officeId, span }) => !at(weekly, officeId).some((own) => holds(own, span)))
      .map(({ officeId, span }) => added({ kind: "available", officeId, reason: null, ...span })),
    // Weekly time the windows leave out is taken away, office by office.
    ...[...new Set(weekly.map(({ officeId }) => officeId))].flatMap((officeId) =>
      without(joined(at(weekly, officeId)), at(wanted, officeId)).map((span) =>
        added({ kind: "unavailable", officeId, reason: null, ...span }),
      ),
    ),
  ];
}

export function changeDay<Known extends Exception>(
  { rows, exceptions }: { readonly rows: Hours["rows"]; readonly exceptions: readonly Known[] },
  command: Pick<DayHoursCommand, "date" | "scope" | "windows">,
): DayChange<Known> {
  const day = daySpan(command.date);
  // The day's one-off hours go; any part of them outside the day stays.
  const removed = exceptions.filter(
    (exception) => exception.reason === null && overlaps(exception, day),
  );
  const outside = removed.flatMap(({ kind, officeId, from, until }) =>
    without([{ from, until }], [day]).map((span) =>
      added({ kind, officeId, reason: null, ...span }),
    ),
  );
  return command.scope === "weekday_from"
    ? { rows: weekdayFrom(rows, command), added: outside, removed }
    : { rows, added: [...outside, ...forDay(rows, command)], removed };
}

/** The hours as a change leaves them. */
export const changed = ({ exceptions }: Hours, change: DayChange): Hours => ({
  rows: change.rows,
  exceptions: [
    ...exceptions.filter(({ id }) => !change.removed.some((gone) => gone.id === id)),
    ...change.added,
  ],
});
