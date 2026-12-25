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
  DayHoursOutcome,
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
import type {
  CanPlaceInput,
  CanPlaceOutcome,
  DayScheduleOutcome,
  RememberWeekProviderOutcome,
  WeekProviderOutcome,
  WeekScheduleInput,
  WeekScheduleOutcome,
} from "@/domains/scheduling/contract/grid-contracts";
import {
  appointmentAvailabilityInputSchema,
  appointmentAvailabilityOutcomeSchema,
  monthAvailabilityInputSchema,
  monthAvailabilityOutcomeSchema,
  monthSchema,
  monthSummaryOutcomeSchema,
} from "@/domains/scheduling/contract/read-contracts";
import type {
  AppointmentAvailabilityInput,
  AppointmentAvailabilityOutcome,
  AppointmentReadOutcome,
  MonthAvailabilityInput,
  MonthAvailabilityOutcome,
  MonthSummaryOutcome,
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
export async function readAppointment(
  actor: Actor,
  id: string,
  db?: CallConnection,
): Promise<AppointmentReadOutcome> {
  if (!z.uuid().safeParse(id).success) return INVALID;
  return call(
    "portal_read_appointment",
    { p_actor_id: actor.id, p_id: id, p_history_before: null },
    appointmentReadDatabaseSchema,
    db,
  );
}

/** One day's open starts at a provider and office. */
export async function readAvailability(
  actor: Actor,
  input: AppointmentAvailabilityInput,
  db?: CallConnection,
): Promise<AppointmentAvailabilityOutcome> {
  const parsed = appointmentAvailabilityInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  return call(
    "portal_available_appointment_slots",
    {
      p_actor_id: actor.id,
      p_provider_id: parsed.data.providerId,
      p_location_id: parsed.data.locationId,
      p_date: parsed.data.date,
      p_appointment_type_id: parsed.data.appointmentTypeId,
      p_patient_id: null,
      p_appointment_id: parsed.data.appointmentId,
      p_interval_minutes: SLOT_INTERVAL_MINUTES,
    },
    appointmentAvailabilityOutcomeSchema,
    db,
  );
}

/** Whether an appointment can land on one provider, office and start. */
export async function canPlaceAppointment(
  actor: Actor,
  input: CanPlaceInput,
  db?: CallConnection,
): Promise<CanPlaceOutcome> {
  const parsed = canPlaceInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  return call(
    "portal_can_place_appointment",
    {
      p_actor_id: actor.id,
      p_appointment_id: parsed.data.appointmentId,
      p_provider_id: parsed.data.providerId,
      p_location_id: parsed.data.locationId,
      p_starts_at: parsed.data.startsAt,
    },
    canPlaceOutcomeSchema,
    db,
  );
}

/* ---- What can be booked ---- */

/** The practice's active providers, by name. */
export async function readProviderCatalog(
  actor: Actor,
  db?: CallConnection,
): Promise<ProviderCatalogOutcome> {
  return call(
    "portal_scheduling_catalog",
    {
      p_actor_id: actor.id,
      p_entity: "provider",
      p_query: "",
      p_active: true,
      p_limit: PROVIDER_CATALOG_LIMIT,
      p_after_name: null,
      p_after_id: null,
    },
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
    {
      p_actor_id: actor.id,
      p_entity: "appointment_type",
      p_query: "",
      p_active: true,
      p_limit: TYPE_CATALOG_LIMIT,
      p_after_name: null,
      p_after_id: null,
    },
    typeCatalogDatabaseSchema,
    db,
  );
}

/* ---- The calendar ---- */

/** The month view: how many visits each practice day still has open. */
export async function readMonthSummary(
  actor: Actor,
  month: string,
  db?: CallConnection,
): Promise<MonthSummaryOutcome> {
  const parsed = monthSchema.safeParse(month);
  if (!parsed.success) return INVALID;
  return call(
    "portal_schedule_month_summary",
    {
      p_actor_id: actor.id,
      p_month: `${parsed.data}-01`,
      p_location_id: null,
      p_appointment_type_id: null,
    },
    monthSummaryOutcomeSchema,
    db,
  );
}

/** The month a patient can be booked into: one type's open starts, per provider and day. */
export async function readMonthAvailability(
  actor: Actor,
  input: MonthAvailabilityInput,
  db?: CallConnection,
): Promise<MonthAvailabilityOutcome> {
  const parsed = monthAvailabilityInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  return call(
    "portal_schedule_month_availability",
    {
      p_actor_id: actor.id,
      p_month: `${parsed.data.month}-01`,
      p_appointment_type_id: parsed.data.appointmentTypeId,
      p_request_location: parsed.data.location,
      p_patient_id: parsed.data.patientId,
    },
    monthAvailabilityOutcomeSchema,
    db,
  );
}

/** One provider's week, or up to three side by side. */
export async function readWeek(
  actor: Actor,
  input: WeekScheduleInput,
  db?: CallConnection,
): Promise<WeekScheduleOutcome> {
  const parsed = weekScheduleInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  return call(
    "portal_schedule_week",
    {
      p_actor_id: actor.id,
      p_week_start: parsed.data.weekStart,
      p_provider_ids: parsed.data.providerIds,
      p_location_id: null,
      p_appointment_type_id: null,
    },
    weekScheduleOutcomeSchema,
    db,
  );
}

/** Every provider working one date. */
export async function readDay(
  actor: Actor,
  date: string,
  db?: CallConnection,
): Promise<DayScheduleOutcome> {
  const parsed = dayScheduleDateSchema.safeParse(date);
  if (!parsed.success) return INVALID;
  return call(
    "portal_schedule_day",
    { p_actor_id: actor.id, p_date: parsed.data, p_appointment_type_id: null },
    dayScheduleOutcomeSchema,
    db,
  );
}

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

export async function saveWeekProvider(
  actor: Actor,
  providerId: string,
  db?: CallConnection,
): Promise<RememberWeekProviderOutcome> {
  if (!z.uuid().safeParse(providerId).success) return INVALID;
  return call(
    "portal_remember_week_provider",
    { p_actor_id: actor.id, p_provider_id: providerId },
    rememberWeekProviderOutcomeSchema,
    db,
  );
}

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
  const { idempotencyKey, command } = parsed.data;
  const fingerprint = signCommand(SIGNING, {
    actorId: actor.id,
    action: "settings_command",
    command,
  });
  if (fingerprint === null) return UNAVAILABLE;
  return call(
    // The booking interval is the practice's, not a provider's, type's or office's.
    command.kind === "set_booking_interval"
      ? "portal_set_booking_interval"
      : "portal_save_scheduling_settings",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    settingsCommandOutcomeSchema,
    db,
  );
}

/* ---- One day's hours ---- */

/* The Day view's Hours sheet (issue #353): every bookable provider's hours on one day. Admins
   only; the database refuses anyone else. */
export async function readDayHours(
  actor: Actor,
  date: string,
  db?: CallConnection,
): Promise<DayHoursOutcome> {
  const parsed = dateSchema.safeParse(date);
  if (!parsed.success) return INVALID;
  return call(
    "portal_day_hours",
    { p_actor_id: actor.id, p_date: parsed.data },
    dayHoursOutcomeSchema,
    db,
  );
}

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
  const { idempotencyKey, command } = parsed.data;
  const fingerprint = signCommand(SIGNING, {
    actorId: actor.id,
    action: "day_hours_command",
    command,
  });
  if (fingerprint === null) return UNAVAILABLE;
  return call(
    "portal_set_provider_day_hours",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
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
  const command = { changeId, expectedVersion };
  const fingerprint = signCommand(SIGNING, {
    actorId: actor.id,
    action: "day_hours_undo",
    command,
  });
  if (fingerprint === null) return UNAVAILABLE;
  return call(
    "portal_undo_provider_day_hours",
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    dayHoursUndoOutcomeSchema,
    db,
  );
}
