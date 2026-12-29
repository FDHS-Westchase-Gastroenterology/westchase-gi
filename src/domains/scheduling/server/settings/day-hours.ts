import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import {
  dayHoursCommandInputSchema,
  dayHoursCommandOutcomeSchema,
  dayHoursUndoInputSchema,
  dayHoursUndoOutcomeSchema,
} from "@/domains/scheduling/contract/day-hours-contracts";
import type {
  DayHoursCommandInput,
  DayHoursCommandOutcome,
  DayHoursUndoInput,
  DayHoursUndoOutcome,
} from "@/domains/scheduling/contract/day-hours-contracts";
import { TIME_OFF_REASONS } from "@/domains/scheduling/contract/settings-contracts";
import { rowsOn, windowOn } from "@/domains/scheduling/server/hours-rules";
import type { Exception, Hours } from "@/domains/scheduling/server/model";
import { hoursOf, readPractice, SCHEDULING_SIGNING } from "@/domains/scheduling/server/practice";
import { fromExceptionSlot } from "@/domains/scheduling/server/records/calendar-slots";
import type { StoredException } from "@/domains/scheduling/server/records/calendar-slots";
import type { HoursRow, Provider } from "@/domains/scheduling/server/records/provider-record";
import { readChange, refuse } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import { MedplumFailure } from "@/platform/medplum/failure";
import { idFrom } from "@/platform/medplum/fhir";
import type { Receipt } from "@/platform/medplum/receipt";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { holds, joined, overlaps, without } from "@/platform/time/intervals";
import { daySpan, weekdayOf } from "@/platform/time/practice-clock";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

import { runAdminSchedulingCommand } from "./command";
import { countOpen, impactOf, readAround, saveExceptions } from "./impact";
import { applyProvider } from "./provider-changes";
import { endedBefore, weekRefusal } from "./weekly-hours";

/* One provider's hours on one day, or on that weekday from the day on, and taking such a change
   back. */

type Command = z.output<typeof dayHoursCommandInputSchema>["command"];
type Undo = Omit<z.output<typeof dayHoursUndoInputSchema>, "idempotencyKey">;

interface DayChange<Known extends Exception = Exception> {
  readonly rows: readonly HoursRow[];
  readonly added: readonly Exception[];
  readonly removed: readonly Known[];
}

const newException = (exception: Omit<Exception, "id">): Exception => ({
  ...exception,
  id: randomUUID(),
});

function weekdayFrom(
  rows: readonly HoursRow[],
  { date, windows }: Pick<Command, "date" | "windows">,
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

function forDay(
  rows: readonly HoursRow[],
  { date, windows }: Pick<Command, "date" | "windows">,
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
      .map(({ officeId, span }) =>
        newException({ kind: "available", officeId, reason: null, ...span }),
      ),
    // Weekly time the windows leave out is taken away, office by office.
    ...[...new Set(weekly.map(({ officeId }) => officeId))].flatMap((officeId) =>
      without(joined(at(weekly, officeId)), at(wanted, officeId)).map((span) =>
        newException({ kind: "unavailable", officeId, reason: null, ...span }),
      ),
    ),
  ];
}

function changeDay<Known extends Exception>(
  { rows, exceptions }: { readonly rows: Hours["rows"]; readonly exceptions: readonly Known[] },
  command: Pick<Command, "date" | "scope" | "windows">,
): DayChange<Known> {
  const day = daySpan(command.date);
  const removed = exceptions.filter(
    (exception) => exception.reason === null && overlaps(exception, day),
  );
  const outside = removed.flatMap(({ kind, officeId, from, until }) =>
    without([{ from, until }], [day]).map((span) =>
      newException({ kind, officeId, reason: null, ...span }),
    ),
  );
  return command.scope === "weekday_from"
    ? { rows: weekdayFrom(rows, command), added: outside, removed }
    : { rows, added: [...outside, ...forDay(rows, command)], removed };
}

const changed = ({ exceptions }: Hours, change: DayChange): Hours => ({
  rows: change.rows,
  exceptions: [
    ...exceptions.filter(({ id }) => !change.removed.some((gone) => gone.id === id)),
    ...change.added,
  ],
});

/** Hours can be set this far ahead. */
const HORIZON_DAYS = 730;
const ACTION = "scheduling.set_provider_day_hours";

async function decideDay(
  { reader, tx, now }: CommandState,
  command: Command,
): Promise<Decision<DayHoursCommandOutcome>> {
  const { providerId, date, scope, windows, dryRun } = command;
  const today = practiceDate(now);
  if (date < today || date > addDays(today, HORIZON_DAYS)) return refuse("invalid_command");
  const practice = await readPractice(reader);
  const current = practice.providers.find(({ id }) => id === providerId);
  if (current === undefined) return refuse("not_found");
  if (!current.active || !current.bookable) return refuse("provider_not_bookable");
  if (String(current.version) !== command.expectedVersion)
    return refuse("stale_version", current.version);

  const isWeekly = scope === "weekday_from";
  const { changes, visits } = await readAround(reader, practice, { date, providerId, isWeekly });
  const refusal = weekRefusal(
    practice.offices,
    windows.map(({ locationId, ...window }) => ({
      ...window,
      officeId: locationId,
      weekday: weekdayOf(date),
      followsOffice: false,
    })),
  );
  if (refusal === "location_unavailable") return refuse(refusal);
  const isClosed = changes.closures.some(
    (closure) =>
      closure.date === date && windows.some(({ locationId }) => locationId === closure.officeId),
  );
  if (!isWeekly && isClosed) return refuse("location_closed");
  if (refusal !== null) return refuse(refusal);

  const before = hoursOf(current, changes);
  const change = changeDay(
    { rows: current.hours, exceptions: changes.exceptions.get(providerId) ?? [] },
    command,
  );
  const next = changed(before, change);
  const failure = await impactOf({ reader, practice, now }, { before, next, visits, date });
  if (failure !== null) return { refuse: failure };
  const openCount = countOpen(practice, current, { hours: next, changes, visits, date, now });
  const known = { ok: true, entity: "provider", id: providerId, openCount } as const;
  if (dryRun) return { refuse: { ...known, dryRun: true, version: String(current.version) } };

  saveExceptions(tx, current, change);
  const applied = applyProvider(
    { reader, tx, now, practice, today },
    current,
    { hours: change.rows },
    isWeekly ? "hoursVersion" : "version",
    change,
  );
  return {
    answer: { ...known, dryRun: false, version: String(applied.version), changeId: tx.changeId },
    audit: {
      action: ACTION,
      effect: "U",
      about: applied.about,
      details: {
        entity: "provider",
        version: applied.version,
        after: { dayHours: { scope, date } },
      },
    },
    facts: {
      entity: "provider",
      id: providerId,
      version: applied.version,
      before: applied.before,
      after: {
        ...applied.after,
        dayHours: { scope, date, windows: windows.map((window) => ({ ...window })) },
      },
      moved: [],
    },
  };
}

export const dayHoursIntent = (actor: Pick<Actor, "id">, command: Command) =>
  intentOf(SCHEDULING_SIGNING, actor, command, "day_hours_command");
export const dayHoursUndoIntent = (actor: Pick<Actor, "id">, command: Undo) =>
  intentOf(SCHEDULING_SIGNING, actor, command, "day_hours_undo");

/** Sets a provider's hours for a day, or for its weekday from that day on. */
export async function executeDayHoursCommand(
  actor: Actor,
  input: Readonly<DayHoursCommandInput>,
): Promise<DayHoursCommandOutcome> {
  return runAdminSchedulingCommand(actor, input, {
    schema: dayHoursCommandInputSchema,
    reply: dayHoursCommandOutcomeSchema,
    intent: ({ command }) => dayHoursIntent(actor, command),
    isDryRun: ({ command }) => command.dryRun,
    decide: async (state, { command }) => decideDay(state, command),
  });
}

/* Taking a change back. */

/** What the change left in its receipt, which is all that says how the day was before it. */
const factsSchema = z.object({
  id: z.string(),
  version: z.int(),
  before: z.object({
    hours: z.array(
      z.object({
        id: z.string(),
        locationId: z.string(),
        weekday: z.int(),
        openMinute: z.int(),
        closeMinute: z.int(),
        validFrom: z.string(),
        validTo: z.string().nullable(),
        followsOffice: z.boolean(),
      }),
    ),
    exceptions: z.array(
      z.object({
        id: z.string(),
        locationId: z.string().nullable(),
        kind: z.enum(["available", "unavailable"]),
        startsAt: z.iso.datetime(),
        endsAt: z.iso.datetime(),
        reason: z.enum(TIME_OFF_REASONS).nullable(),
      }),
    ),
  }),
  after: z.object({
    dayHours: z.object({ scope: z.enum(["date", "weekday_from"]), date: z.string() }),
  }),
});

/** The one-off hours a change added, as they still stand. */
async function addedBy(
  reader: FhirReader,
  { effects }: Receipt,
): Promise<readonly StoredException[]> {
  const ids = effects
    .filter(({ priorVersion }) => priorVersion === null)
    .map(({ reference }) => idFrom({ reference }, "Slot"))
    .filter((id) => id !== null);
  const slots = await reader.many("Slot", ids);
  const exceptions = slots.map((slot) => fromExceptionSlot(slot)).filter((slot) => slot !== null);
  // Nothing takes them off the calendar without moving the provider's version on.
  if (exceptions.length !== ids.length) throw new MedplumFailure("integrity");
  return exceptions;
}

const sameRows = (current: Provider, next: Hours["rows"]) =>
  JSON.stringify(current.hours.map(({ id }) => id).toSorted()) ===
    JSON.stringify(next.map(({ id }) => id).toSorted()) &&
  next.every((row) =>
    current.hours.some(({ id, validTo }) => id === row.id && validTo === row.validTo),
  );

async function decideUndo(
  { reader, tx, now }: CommandState,
  { changeId, expectedVersion }: Undo,
): Promise<Decision<DayHoursUndoOutcome>> {
  const receipt = await readChange(reader, changeId);
  if (receipt?.action !== ACTION) return refuse("not_found");
  const facts = factsSchema.safeParse(receipt.facts);
  if (!facts.success) throw new MedplumFailure("integrity");
  const { id: providerId, version: changeVersion, before: prior, after } = facts.data;
  const { scope, date } = after.dayHours;
  const practice = await readPractice(reader);
  const current = practice.providers.find(({ id }) => id === providerId);
  if (current === undefined) return refuse("not_found");
  if (String(current.version) !== expectedVersion || changeVersion !== current.version) {
    return refuse("stale_version", current.version);
  }

  const isWeekly = scope === "weekday_from";
  const [{ changes, visits }, removed] = await Promise.all([
    readAround(reader, practice, { date, providerId, isWeekly }),
    addedBy(reader, receipt),
  ]);
  const change: DayChange<StoredException> = {
    rows: prior.hours.map(({ locationId, ...row }) => ({ ...row, officeId: locationId })),
    added: prior.exceptions.map(({ locationId, startsAt, endsAt, ...exception }) => ({
      ...exception,
      officeId: locationId,
      from: Date.parse(startsAt),
      until: Date.parse(endsAt),
    })),
    removed,
  };
  const before = hoursOf(current, changes);
  const next = changed(before, change);
  const failure = await impactOf({ reader, practice, now }, { before, next, visits, date });
  if (failure !== null) return { refuse: failure };

  saveExceptions(tx, current, change);
  const applied = applyProvider(
    { reader, tx, now, practice, today: practiceDate(now) },
    current,
    { hours: change.rows },
    sameRows(current, change.rows) ? "version" : "hoursVersion",
    change,
  );
  return {
    answer: { ok: true, entity: "provider", id: providerId, version: String(applied.version) },
    audit: {
      action: "scheduling.undo",
      undid: ACTION,
      effect: "U",
      about: applied.about,
      details: { entity: "provider", version: applied.version, compensates_change_id: changeId },
    },
    facts: {
      entity: "provider",
      id: providerId,
      version: applied.version,
      before: applied.before,
      after: applied.after,
      moved: [],
    },
    undoes: changeId,
  };
}

/** Puts a day's hours back to what they were, when nothing about the provider changed since. */
export async function undoDayHoursChange(
  actor: Actor,
  input: Readonly<DayHoursUndoInput>,
): Promise<DayHoursUndoOutcome> {
  return runAdminSchedulingCommand(actor, input, {
    schema: dayHoursUndoInputSchema,
    reply: dayHoursUndoOutcomeSchema,
    intent: ({ idempotencyKey: _key, ...command }) => dayHoursUndoIntent(actor, command),
    decide: async (state, { idempotencyKey: _key, ...command }) => decideUndo(state, command),
  });
}
