"use server";

import { revalidatePath } from "next/cache";

import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";

import type {
  OpenTimeType,
  WeekAppointmentCommand,
  WeekAppointmentDetail,
  WeekBookCommand,
  WeekRescheduleTimes,
} from "./contract/appointment-card";
import type { SchedulingFailureCode, SchedulingOutcome } from "./contract/commands";
import { dateSchema } from "./contract/commands";
import type {
  DayHoursCommandInput,
  DayHoursCommandOutcome,
  DayHoursOutcome,
  DayHoursUndoInput,
  DayHoursUndoOutcome,
} from "./contract/day-hours-contracts";
import type { PlacementRefusal } from "./contract/grid-contracts";
import type {
  SchedulingSettingsCommandInput,
  SettingsCommandOutcome,
} from "./contract/settings-contracts";
import {
  executeDayHoursCommand,
  executeSchedulingOperation,
  executeSchedulingSettingsCommand,
  readDayHours,
  readSchedulingSettings,
  undoDayHoursChange,
} from "./server/service";

/* The Schedule's server side: the remembered provider, the appointment
   card's read and commands, the open-time card's booking, Reschedule's day
   of starts (issue #345), one day's hours, and the scheduling settings
   (issue #352). Each returns an outcome rather than throwing, so a throw on
   the client is only ever the transport. Every one goes through the
   scheduling service, which checks the actor and re-checks every start. */

interface Failure {
  readonly ok: false;
  readonly code: SchedulingFailureCode;
}

function changed() {
  revalidatePath("/admin/schedule");
  revalidatePath("/admin");
}

/** Remember the single provider staff last picked. A failed write never
   blocks the view: the next visit falls back to the first active one. */
export async function rememberWeekProvider(providerId: string): Promise<{ readonly ok: boolean }> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "remember_week_provider",
    providerId,
  });
  return { ok: outcome.ok };
}

export type WeekAppointmentOutcome =
  | { readonly ok: true; readonly detail: WeekAppointmentDetail }
  | Failure;

export async function readWeekAppointment(id: string): Promise<WeekAppointmentOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const read = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "read_appointment",
    id,
    historyBefore: null,
  });
  if (!read.ok) return { ok: false, code: read.code };
  if (!("appointment" in read)) return { ok: false, code: "unavailable" };
  const { appointment, request } = read;
  return {
    ok: true,
    detail: {
      observedAt: read.observedAt,
      id: appointment.id,
      version: appointment.version,
      patientId: appointment.patientId,
      providerId: appointment.providerId,
      locationId: appointment.locationId,
      appointmentTypeId: appointment.appointmentTypeId,
      sourceRequestId: appointment.sourceRequestId,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      status: appointment.status,
      patientName: appointment.patientName,
      providerName: appointment.providerName,
      locationName: appointment.locationName,
      appointmentTypeName: appointment.appointmentTypeName,
      patientPhone: appointment.patientPhone,
      /* The request moves with the appointment only while the workflow
         manages it; then a reschedule or cancel carries its version. */
      requestVersion:
        appointment.requestWorkflowManaged && request !== null ? request.version : null,
    },
  };
}

/** The request a request-linked command moved: where it went, which the
   cancel toast says, and its new version, which that command's Undo sends. */
export interface WeekCommandRequest {
  readonly state: string;
  readonly version: number;
  readonly callAgainAt: string | null;
}

/** A command that lands names the appointment and its new version, which
   is what Undo sends back. */
export type WeekCommandOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly version: number;
      readonly request: WeekCommandRequest | null;
    }
  | Failure;

function landed(outcome: SchedulingOutcome): WeekCommandOutcome {
  if (!outcome.ok) return { ok: false, code: outcome.code };
  if (!("version" in outcome) || !("entity" in outcome)) return { ok: false, code: "unavailable" };
  changed();
  const { request } = outcome;
  return {
    ok: true,
    id: outcome.id,
    version: outcome.version,
    request:
      request === undefined
        ? null
        : { state: request.state, version: request.version, callAgainAt: request.callAgainAt },
  };
}

export async function weekAppointmentCommand(
  input: Readonly<{ idempotencyKey: string; command: WeekAppointmentCommand }>,
): Promise<WeekCommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "command",
    idempotencyKey: input.idempotencyKey,
    command: input.command,
  });
  return landed(outcome);
}

export type WeekRescheduleOutcome =
  | { readonly ok: true; readonly times: WeekRescheduleTimes }
  | Failure;

/** One day's open starts for moving an appointment: its own provider and
   office, keeping its booked duration. */
export async function readRescheduleTimes(
  input: Readonly<{ appointmentId: string; providerId: string; locationId: string; date: string }>,
): Promise<WeekRescheduleOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const read = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "availability",
    providerId: input.providerId,
    locationId: input.locationId,
    date: input.date,
    appointmentTypeId: null,
    patientId: null,
    appointmentId: input.appointmentId,
    intervalMinutes: 15,
  });
  if (!read.ok) return { ok: false, code: read.code };
  if (!("slots" in read)) return { ok: false, code: "unavailable" };
  return {
    ok: true,
    times: {
      date: read.date,
      slots: read.slots.map((slot) => ({ startsAt: slot.startsAt, time: slot.time })),
    },
  };
}

export type OpenTimeTypesOutcome =
  | { readonly ok: true; readonly types: readonly OpenTimeType[] }
  | { readonly ok: false };

/** The visit types a provider takes, for the open-time card's choice. Only
   the types leave the settings read: it also carries patient names. */
export async function readOpenTimeTypes(providerId: string): Promise<OpenTimeTypesOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const settings = await readSchedulingSettings(serviceClient(), session.id);
  if (!settings.ok) return { ok: false };
  return {
    ok: true,
    types: settings.types
      .filter((type) => type.active && type.providerIds.includes(providerId))
      .toSorted((a, b) => a.sortOrder - b.sortOrder)
      .map((type) => ({
        id: type.id,
        name: type.name,
        durationMinutes: type.durationMinutes,
        version: type.version,
      })),
  };
}

export type OpenTimeFitOutcome =
  | {
      readonly ok: true;
      readonly fits: boolean;
      readonly endsAt: string | null;
      readonly expectedTypeVersion: number;
      readonly next: { readonly startsAt: string; readonly time: string } | null;
    }
  | Failure;

/** Whether one open start still fits a chosen visit type, and when it
   ends; when it does not, the next start that does. */
export async function readOpenTimeFit(
  input: Readonly<{
    providerId: string;
    locationId: string;
    date: string;
    appointmentTypeId: string;
    startsAt: string;
  }>,
): Promise<OpenTimeFitOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const read = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "availability",
    providerId: input.providerId,
    locationId: input.locationId,
    date: input.date,
    appointmentTypeId: input.appointmentTypeId,
    patientId: null,
    appointmentId: null,
    intervalMinutes: 15,
  });
  if (!read.ok) return { ok: false, code: read.code };
  if (!("slots" in read)) return { ok: false, code: "unavailable" };
  const at = Date.parse(input.startsAt);
  const match = read.slots.find((slot) => Date.parse(slot.startsAt) === at);
  const next = read.slots.find((slot) => Date.parse(slot.startsAt) > at);
  return {
    ok: true,
    fits: match !== undefined,
    endsAt: match?.endsAt ?? null,
    expectedTypeVersion: read.expectedTypeVersion,
    next: next === undefined ? null : { startsAt: next.startsAt, time: next.time },
  };
}

export async function bookOpenTime(
  input: Readonly<{ idempotencyKey: string; command: WeekBookCommand }>,
): Promise<WeekCommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "command",
    idempotencyKey: input.idempotencyKey,
    command: { kind: "book", ...input.command, sourceRequestId: null, requestVersion: null },
  });
  return landed(outcome);
}

/** Undo the appointment's latest change: the server reverts it only while
   it is still the latest and under 15 minutes old, and otherwise refuses
   with undo_unavailable. */
export async function undoAppointmentChange(
  input: Readonly<{
    idempotencyKey: string;
    id: string;
    expectedVersion: number;
    requestVersion?: number | null;
  }>,
): Promise<WeekCommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const outcome = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "command",
    idempotencyKey: input.idempotencyKey,
    command: {
      kind: "undo",
      id: input.id,
      expectedVersion: input.expectedVersion,
      requestVersion: input.requestVersion ?? null,
    },
  });
  return landed(outcome);
}

export type CanPlaceAnswer =
  | { readonly ok: true; readonly placeable: true }
  | {
      readonly ok: true;
      readonly placeable: false;
      readonly refusal: PlacementRefusal;
      /** The appointment already holding the time, when the refusal is slot_booked. */
      readonly conflictId: string | null;
    }
  | Failure;

/** Whether a dragged appointment can land on one provider, location and
   start. The Day view asks once per destination while the card is over it;
   Reschedule still checks every rule when the card drops. */
export async function canPlaceAppointment(
  input: Readonly<{
    appointmentId: string;
    providerId: string;
    locationId: string;
    startsAt: string;
  }>,
): Promise<CanPlaceAnswer> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const read = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "can_place",
    ...input,
  });
  if (!read.ok) return { ok: false, code: read.code };
  if (!("placeable" in read)) return { ok: false, code: "unavailable" };
  return read.placeable
    ? { ok: true, placeable: true }
    : { ok: true, placeable: false, refusal: read.refusal, conflictId: read.conflictId ?? null };
}

/* The Settings window's Schedule group (issue #352) applies each change as it is made. One
   action carries every granular command: the scheduling service validates and signs it, and the
   database applies the admin gate, the version check and the conflict scan. A staff member who
   reaches this endpoint is refused here and again by the database. */

function settingsChanged() {
  revalidatePath("/admin/settings", "layout");
  revalidatePath("/admin/schedule");
  revalidatePath("/admin");
}

export async function applySettingsCommand(
  input: Readonly<SchedulingSettingsCommandInput>,
): Promise<SettingsCommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (session.role !== "admin") return { ok: false, code: "forbidden" };
  const outcome = await executeSchedulingSettingsCommand(serviceClient(), session.id, input);
  // A dry run only reads the bookings a change would cover.
  if (outcome.ok && outcome.dryRun !== true) settingsChanged();
  return outcome;
}

/* The Day view's Hours sheet (issue #353) sets a provider's hours for one day, or for that
   weekday from the day on, and undoes the change from the toast. The scheduling service
   validates and signs each command, and the sheet reads the day fresh each time it opens; the database applies the admin gate, the version check,
   the office-hours bound and the stranded-booking scan. A staff member who reaches these
   endpoints is refused here and again by the database. */

export async function readDayHoursFor(date: string): Promise<DayHoursOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (session.role !== "admin") return { ok: false, code: "forbidden" };
  const day = dateSchema.safeParse(date);
  if (!day.success) return { ok: false, code: "invalid_command" };
  return readDayHours(serviceClient(), session.id, day.data);
}

export async function setDayHours(
  input: Readonly<DayHoursCommandInput>,
): Promise<DayHoursCommandOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (session.role !== "admin") return { ok: false, code: "forbidden" };
  const outcome = await executeDayHoursCommand(serviceClient(), session.id, input);
  // A dry run only answers what the change would do.
  if (outcome.ok && !outcome.dryRun) settingsChanged();
  return outcome;
}

export async function undoDayHours(
  input: Readonly<DayHoursUndoInput>,
): Promise<DayHoursUndoOutcome> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  if (session.role !== "admin") return { ok: false, code: "forbidden" };
  const outcome = await undoDayHoursChange(serviceClient(), session.id, input);
  if (outcome.ok) settingsChanged();
  return outcome;
}
