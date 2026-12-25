import "server-only";

import { z } from "zod";

import {
  appointmentCommandInputSchema,
  dateSchema,
  schedulingCommandOutcomeSchema,
} from "@/domains/scheduling/contract/commands";
import type {
  AppointmentCommandInput,
  SchedulingCommandOutcome,
} from "@/domains/scheduling/contract/commands";
import {
  dayHoursCommandInputSchema,
  dayHoursCommandOutcomeSchema,
  dayHoursOutcomeSchema,
  dayHoursUndoInputSchema,
  dayHoursUndoOutcomeSchema,
} from "@/domains/scheduling/contract/day-hours-contracts";
import type {
  DayHoursCommandInput,
  DayHoursCommandOutcome,
  DayHoursUndoInput,
  DayHoursUndoOutcome,
} from "@/domains/scheduling/contract/day-hours-contracts";
import {
  canPlaceInputSchema,
  canPlaceOutcomeSchema,
  dayScheduleDateSchema,
  dayScheduleOutcomeSchema,
  rememberWeekProviderOutcomeSchema,
  weekProviderOutcomeSchema,
  weekScheduleInputSchema,
  weekScheduleOutcomeSchema,
} from "@/domains/scheduling/contract/grid-contracts";
import type { WeekProviderOutcome } from "@/domains/scheduling/contract/grid-contracts";
import {
  appointmentAvailabilityInputSchema,
  appointmentAvailabilityOutcomeSchema,
  monthAvailabilityInputSchema,
  monthAvailabilityOutcomeSchema,
  monthSchema,
  monthSummaryOutcomeSchema,
} from "@/domains/scheduling/contract/read-contracts";
import type {
  ProviderCatalogOutcome,
  TypeCatalogOutcome,
} from "@/domains/scheduling/contract/read-contracts";
import {
  schedulingSettingsCommandInputSchema,
  schedulingSettingsOutcomeSchema,
  settingsCommandOutcomeSchema,
} from "@/domains/scheduling/contract/settings-contracts";
import type {
  SchedulingSettingsCommandInput,
  SchedulingSettingsOutcome,
  SettingsCommandOutcome,
} from "@/domains/scheduling/contract/settings-contracts";
import { call } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import { checkedCall } from "@/platform/database/checked-call";
import { callCommand } from "@/platform/database/command";
import { signCommand } from "@/platform/database/command-signature";
import type { Actor } from "@/platform/session/auth";
import { resolveAppointmentStart } from "@/platform/time/time";

import {
  appointmentReadDatabaseSchema,
  providerCatalogDatabaseSchema,
  typeCatalogDatabaseSchema,
} from "./rows";

/* Every scheduling operation, one function each. The input is checked here, the database checks
   who is asking and applies the rules, and a reply neither side recognizes is `unavailable`. */

const SIGNING = { label: "scheduling-command" } as const;
/* The coordination fields joined the appointment commands after signatures were stored, so a
   command without them signs as it did before they existed. */
const APPOINTMENT_SIGNING = {
  ...SIGNING,
  omitWhenNull: ["requestVersion", "callAgainOn", "requestOutcome"],
} as const;

const PROVIDER_CATALOG_LIMIT = 100;
const TYPE_CATALOG_LIMIT = 50;
const SLOT_INTERVAL_MINUTES = 15;

const INVALID = { ok: false, code: "invalid_command" } as const;
const UNAVAILABLE = { ok: false, code: "unavailable" } as const;
const INVALID_LOCAL_TIME = { ok: false, code: "invalid_local_time" } as const;

/* ---- Appointments ---- */

/** Books, moves, cancels, checks in, completes, marks missed, or undoes one appointment. */
export async function executeAppointmentCommand(
  actor: Actor,
  input: Readonly<AppointmentCommandInput>,
  db?: CallConnection,
): Promise<SchedulingCommandOutcome> {
  const parsed = appointmentCommandInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const { idempotencyKey, command: intent } = parsed.data;
  // Sign the validated intent before resolving a date; retries keep their original meaning.
  const fingerprint = signCommand(APPOINTMENT_SIGNING, {
    actorId: actor.id,
    action: "command",
    command: intent,
  });
  if (fingerprint === null) return UNAVAILABLE;
  let command;
  if (intent.kind === "book" || intent.kind === "reschedule") {
    const { start, ...fields } = intent;
    const startsAt = resolveAppointmentStart(start);
    if (startsAt === null) return INVALID_LOCAL_TIME;
    command = { ...fields, startsAt };
  } else if (intent.kind === "cancel") {
    const { callAgainOn, ...fields } = intent;
    const callAgainAt =
      callAgainOn === null ? null : resolveAppointmentStart({ date: callAgainOn, time: "08:00" });
    if (callAgainOn !== null && callAgainAt === null) return INVALID_LOCAL_TIME;
    command = { ...fields, callAgainAt };
  } else command = intent;
  return call(
    "portal_execute_appointment_command",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    schedulingCommandOutcomeSchema,
    db,
  );
}

/** One appointment, with the request it came from and its history. */
export const readAppointment = checkedCall({
  name: "portal_read_appointment",
  input: z.uuid(),
  args: (actor, id) => ({ p_actor_id: actor.id, p_id: id, p_history_before: null }),
  reply: appointmentReadDatabaseSchema,
});

/** One day's open starts at a provider and office. */
export const readAvailability = checkedCall({
  name: "portal_available_appointment_slots",
  input: appointmentAvailabilityInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_provider_id: input.providerId,
    p_location_id: input.locationId,
    p_date: input.date,
    p_appointment_type_id: input.appointmentTypeId,
    p_patient_id: null,
    p_appointment_id: input.appointmentId,
    p_interval_minutes: SLOT_INTERVAL_MINUTES,
  }),
  reply: appointmentAvailabilityOutcomeSchema,
});

/** Whether an appointment can land on one provider, office and start. */
export const canPlaceAppointment = checkedCall({
  name: "portal_can_place_appointment",
  input: canPlaceInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_appointment_id: input.appointmentId,
    p_provider_id: input.providerId,
    p_location_id: input.locationId,
    p_starts_at: input.startsAt,
  }),
  reply: canPlaceOutcomeSchema,
});

/* ---- What can be booked ---- */

const firstActive = (actor: Actor, entity: "provider" | "appointment_type", limit: number) => ({
  p_actor_id: actor.id,
  p_entity: entity,
  p_query: "",
  p_active: true,
  p_limit: limit,
  p_after_name: null,
  p_after_id: null,
});

/** The practice's active providers, by name. */
export async function readProviderCatalog(
  actor: Actor,
  db?: CallConnection,
): Promise<ProviderCatalogOutcome> {
  return call(
    "portal_scheduling_catalog",
    firstActive(actor, "provider", PROVIDER_CATALOG_LIMIT),
    providerCatalogDatabaseSchema,
    db,
  );
}

/** The practice's active appointment types, by name. */
export async function readTypeCatalog(
  actor: Actor,
  db?: CallConnection,
): Promise<TypeCatalogOutcome> {
  return call(
    "portal_scheduling_catalog",
    firstActive(actor, "appointment_type", TYPE_CATALOG_LIMIT),
    typeCatalogDatabaseSchema,
    db,
  );
}

/* ---- The calendar ---- */

/** The month view: how many visits each practice day still has open. */
export const readMonthSummary = checkedCall({
  name: "portal_schedule_month_summary",
  input: monthSchema,
  args: (actor, month) => ({
    p_actor_id: actor.id,
    p_month: `${month}-01`,
    p_location_id: null,
    p_appointment_type_id: null,
  }),
  reply: monthSummaryOutcomeSchema,
});

/** The month a patient can be booked into: one type's open starts, per provider and day. */
export const readMonthAvailability = checkedCall({
  name: "portal_schedule_month_availability",
  input: monthAvailabilityInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_month: `${input.month}-01`,
    p_appointment_type_id: input.appointmentTypeId,
    p_request_location: input.location,
    p_patient_id: input.patientId,
  }),
  reply: monthAvailabilityOutcomeSchema,
});

/** One provider's week, or up to three side by side. */
export const readWeek = checkedCall({
  name: "portal_schedule_week",
  input: weekScheduleInputSchema,
  args: (actor, input) => ({
    p_actor_id: actor.id,
    p_week_start: input.weekStart,
    p_provider_ids: input.providerIds,
    p_location_id: null,
    p_appointment_type_id: null,
  }),
  reply: weekScheduleOutcomeSchema,
});

/** Every provider working one date. */
export const readDay = checkedCall({
  name: "portal_schedule_day",
  input: dayScheduleDateSchema,
  args: (actor, date) => ({ p_actor_id: actor.id, p_date: date, p_appointment_type_id: null }),
  reply: dayScheduleOutcomeSchema,
});

/** The provider this staff member last looked at in the week view. */
export async function readWeekProvider(
  actor: Actor,
  db?: CallConnection,
): Promise<WeekProviderOutcome> {
  return call(
    "portal_schedule_week_provider",
    { p_actor_id: actor.id },
    weekProviderOutcomeSchema,
    db,
  );
}

export const saveWeekProvider = checkedCall({
  name: "portal_remember_week_provider",
  input: z.uuid(),
  args: (actor, providerId) => ({ p_actor_id: actor.id, p_provider_id: providerId }),
  reply: rememberWeekProviderOutcomeSchema,
});

/* ---- Settings ---- */

/* The Settings window's read, for any active staff member. canEdit tells the window whether to
   show edit controls; the commands below enforce the admin gate themselves. */
export async function readSchedulingSettings(
  actor: Actor,
  db?: CallConnection,
): Promise<SchedulingSettingsOutcome> {
  return call(
    "portal_scheduling_settings",
    { p_actor_id: actor.id },
    schedulingSettingsOutcomeSchema,
    db,
  );
}

/* One granular Settings command. The database applies the admin gate, the version check and
   the conflict scan; this layer validates the shape and signs the intent. */
export async function executeSchedulingSettingsCommand(
  actor: Actor,
  input: Readonly<SchedulingSettingsCommandInput>,
  db?: CallConnection,
): Promise<SettingsCommandOutcome> {
  const parsed = schedulingSettingsCommandInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  return callCommand(
    // The booking interval is the practice's, not a provider's, type's or office's.
    parsed.data.command.kind === "set_booking_interval"
      ? "portal_set_booking_interval"
      : "portal_save_scheduling_settings",
    actor,
    { ...SIGNING, action: "settings_command", ...parsed.data },
    settingsCommandOutcomeSchema,
    db,
  );
}

/* ---- One day's hours ---- */

/* The Day view's Hours sheet (issue #353): every bookable provider's hours on one day. Admins
   only; the database refuses anyone else. */
export const readDayHours = checkedCall({
  name: "portal_day_hours",
  input: dateSchema,
  args: (actor, date) => ({ p_actor_id: actor.id, p_date: date }),
  reply: dayHoursOutcomeSchema,
});

/* One provider's hours for a day, or for that weekday from the day on. A dry run answers what
   the change would do and writes nothing; the database applies the admin gate, the version
   check, the office-hours bound and the stranded-booking scan. */
export async function executeDayHoursCommand(
  actor: Actor,
  input: Readonly<DayHoursCommandInput>,
  db?: CallConnection,
): Promise<DayHoursCommandOutcome> {
  const parsed = dayHoursCommandInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  return callCommand(
    "portal_set_provider_day_hours",
    actor,
    { ...SIGNING, action: "day_hours_command", ...parsed.data },
    dayHoursCommandOutcomeSchema,
    db,
  );
}

/* Puts a provider's hours back as they were before one day-hours change, when nothing has
   changed them since. */
export async function undoDayHoursChange(
  actor: Actor,
  input: Readonly<DayHoursUndoInput>,
  db?: CallConnection,
): Promise<DayHoursUndoOutcome> {
  const parsed = dayHoursUndoInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const { idempotencyKey, changeId, expectedVersion } = parsed.data;
  return callCommand(
    "portal_undo_provider_day_hours",
    actor,
    {
      ...SIGNING,
      action: "day_hours_undo",
      idempotencyKey,
      command: { changeId, expectedVersion },
    },
    dayHoursUndoOutcomeSchema,
    db,
  );
}
