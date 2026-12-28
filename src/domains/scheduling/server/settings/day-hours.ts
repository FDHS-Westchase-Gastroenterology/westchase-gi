import "server-only";

import { z } from "zod";

import type { schedulingFailureSchema } from "@/domains/scheduling/contract/commands";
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
import type { Hours } from "@/domains/scheduling/server/model";
import { hoursOf, readPractice } from "@/domains/scheduling/server/practice";
import { fromExceptionSlot } from "@/domains/scheduling/server/records/calendar-slots";
import type { StoredException } from "@/domains/scheduling/server/records/calendar-slots";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import { SCHEDULING_SIGNING } from "@/domains/scheduling/server/signing";
import { answerCommand, readChange } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import { MedplumFailure } from "@/platform/medplum/failure";
import { idFrom } from "@/platform/medplum/fhir";
import type { Receipt } from "@/platform/medplum/receipt";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { weekdayOf } from "@/platform/time/practice-clock";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

import { changed, changeDay } from "./day-change";
import type { DayChange } from "./day-change";
import { countOpen, impactOf, readAround, saveExceptions } from "./day-impact";
import { applyProvider } from "./provider-changes";
import { weekRefusal } from "./weekly-hours";

/* One provider's hours on one day, or on that weekday from the day on, and taking such a change
   back. */

type Command = z.output<typeof dayHoursCommandInputSchema>["command"];
type Undo = Omit<z.output<typeof dayHoursUndoInputSchema>, "idempotencyKey">;

/** Hours can be set this far ahead. */
const HORIZON_DAYS = 730;
const ACTION = "scheduling.set_provider_day_hours";

type Code = z.output<typeof schedulingFailureSchema>["code"];
const refuse = (code: Code) => ({ refuse: { ok: false, code } }) as const;
const stale = (version: number) =>
  ({ refuse: { ok: false, code: "stale_version", currentVersion: String(version) } }) as const;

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
  if (String(current.version) !== command.expectedVersion) return stale(current.version);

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
  const {
    version,
    before: earlier,
    after,
    about,
  } = applyProvider(
    { reader, tx, now, practice, today },
    current,
    { hours: change.rows },
    isWeekly ? "hoursVersion" : "version",
    change,
  );
  return {
    answer: { ...known, dryRun: false, version: String(version), changeId: tx.changeId },
    audit: {
      action: ACTION,
      effect: "U",
      about,
      details: { entity: "provider", version, after: { dayHours: { scope, date } } },
    },
    facts: {
      entity: "provider",
      id: providerId,
      version,
      before: earlier,
      after: {
        ...after,
        dayHours: { scope, date, windows: windows.map((window) => ({ ...window })) },
      },
      moved: [],
    },
  };
}

const intentOf = (
  actor: Pick<Actor, "id">,
  action: "day_hours_command" | "day_hours_undo",
  command: Command | Undo,
): CommandIntent => ({
  signing: SCHEDULING_SIGNING,
  fields: () => ({ actorId: actor.id, action, command }),
});

export const dayHoursIntent = (actor: Pick<Actor, "id">, command: Command) =>
  intentOf(actor, "day_hours_command", command);
export const dayHoursUndoIntent = (actor: Pick<Actor, "id">, command: Undo) =>
  intentOf(actor, "day_hours_undo", command);

/** What both commands share: an administrator gives them, and they are kept with the calendar. */
const guard = (actor: Actor, key: string) => ({
  identity: "scheduling" as const,
  family: "scheduling",
  actor: { kind: "staff" as const, id: actor.id },
  key,
  allow: (member: CommandState["member"]) => member?.role === "admin",
  refusals: {
    forbidden: { ok: false, code: "forbidden" } as const,
    conflict: { ok: false, code: "idempotency_conflict" } as const,
  },
});
const TROUBLE = {
  pending: { ok: false, code: "pending" },
  unavailable: { ok: false, code: "unavailable" },
} as const;

/** Sets a provider's hours for a day, or for its weekday from that day on. */
export async function executeDayHoursCommand(
  actor: Actor,
  input: Readonly<DayHoursCommandInput>,
): Promise<DayHoursCommandOutcome> {
  const parsed = dayHoursCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  return answerCommand<DayHoursCommandOutcome>(
    {
      ...guard(actor, idempotencyKey),
      intent: dayHoursIntent(actor, command),
      reply: dayHoursCommandOutcomeSchema,
      decide: async (state) => decideDay(state, command),
    },
    TROUBLE,
  );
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

/** The change that puts the hours back. */
async function reversal(
  reader: FhirReader,
  receipt: Receipt,
  { before }: z.output<typeof factsSchema>,
): Promise<DayChange<StoredException>> {
  return {
    rows: before.hours.map(({ locationId, ...row }) => ({ ...row, officeId: locationId })),
    added: before.exceptions.map(({ locationId, startsAt, endsAt, ...exception }) => ({
      ...exception,
      officeId: locationId,
      from: Date.parse(startsAt),
      until: Date.parse(endsAt),
    })),
    removed: await addedBy(reader, receipt),
  };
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
  const { id: providerId, version: changeVersion, after } = facts.data;
  const { scope, date } = after.dayHours;
  const practice = await readPractice(reader);
  const current = practice.providers.find(({ id }) => id === providerId);
  if (current === undefined) return refuse("not_found");
  if (String(current.version) !== expectedVersion || changeVersion !== current.version) {
    return stale(current.version);
  }

  const isWeekly = scope === "weekday_from";
  const [{ changes, visits }, change] = await Promise.all([
    readAround(reader, practice, { date, providerId, isWeekly }),
    reversal(reader, receipt, facts.data),
  ]);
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
  const { version, about } = applied;
  return {
    answer: { ok: true, entity: "provider", id: providerId, version: String(version) },
    audit: {
      action: "scheduling.undo",
      undid: ACTION,
      effect: "U",
      about,
      details: { entity: "provider", version, compensates_change_id: changeId },
    },
    facts: {
      entity: "provider",
      id: providerId,
      version,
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
  const parsed = dayHoursUndoInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, ...command } = parsed.data;
  return answerCommand<DayHoursUndoOutcome>(
    {
      ...guard(actor, idempotencyKey),
      intent: dayHoursUndoIntent(actor, command),
      reply: dayHoursUndoOutcomeSchema,
      decide: async (state) => decideUndo(state, command),
    },
    TROUBLE,
  );
}
