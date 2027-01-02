import { z } from "zod";

import { REQUEST_STATES } from "@/domains/requests/contract/workflow";
import {
  commandInput,
  dateSchema,
  failureSchema,
  outcome,
  timestampSchema,
  versionSchema,
} from "@/platform/contract";
import type { Failure, ReadOutcome } from "@/platform/contract";
import { appointmentStartSchema } from "@/platform/time/time";
import type { PRACTICE_TIME_ZONE } from "@/platform/time/time";

export const schedulingEntitySchema = z.enum(["provider", "location", "appointment_type"]);
export const weekdaySchema = z.number().int().min(0).max(6);
export const quarterMinuteSchema = z
  .number()
  .int()
  .refine((minute) => minute % 15 === 0);
export const openMinuteSchema = quarterMinuteSchema.pipe(z.number().min(0).max(1425));
export const closeMinuteSchema = quarterMinuteSchema.pipe(z.number().min(15).max(1440));

export interface Named {
  readonly id: string;
  readonly name: string;
}

export interface ScheduleReferenceType extends Named {
  readonly durationMinutes: number;
  readonly version: string;
}

export interface DayWindow {
  readonly locationId: string;
  readonly openMinute: number;
  readonly closeMinute: number;
}

export interface WeekdayWindow {
  readonly weekday: number;
  readonly openMinute: number;
  readonly closeMinute: number;
}

/** When a read of the calendar was made, by the practice's clock. */
export interface ReadAt {
  readonly observedAt: string;
  readonly today: string;
  readonly timeZone: typeof PRACTICE_TIME_ZONE;
}

export interface VisitTiming {
  readonly durationMinutes: number;
  readonly bufferBeforeMinutes: number;
  readonly bufferAfterMinutes: number;
}

export type SchedulingReadOutcome<Ok extends object> = ReadOutcome<Ok, SchedulingFailureCode>;
export type SchedulingFailure = Failure<SchedulingFailureCode>;

export const appointmentStatusSchema = z.enum([
  "scheduled",
  "checked_in",
  "completed",
  "no_show",
  "cancelled",
]);
export type AppointmentStatus = z.output<typeof appointmentStatusSchema>;
const reasonSchema = z.string().trim().min(1).max(500);
/* The Lucide icons an appointment type can wear on the schedule's blocks. Icons, not colors:
   a block's color means its status. */
export const APPOINTMENT_TYPE_ICONS = [
  "user-plus",
  "history",
  "stethoscope",
  "clipboard-check",
  "syringe",
  "droplet",
  "microscope",
  "pill",
  "activity",
  "file-text",
] as const;
export type AppointmentTypeIcon = (typeof APPOINTMENT_TYPE_ICONS)[number];
export const appointmentTypeIconSchema = z.enum(APPOINTMENT_TYPE_ICONS);

const existingAppointment = { id: z.uuid(), expectedVersion: versionSchema };
const appointmentCommandSchema = z.discriminatedUnion("kind", [
  z
    .strictObject({
      kind: z.literal("book"),
      patientId: z.uuid(),
      providerId: z.uuid(),
      locationId: z.uuid(),
      appointmentTypeId: z.uuid(),
      expectedTypeVersion: versionSchema,
      sourceRequestId: z.uuid().nullable().default(null),
      start: appointmentStartSchema,
      requestVersion: versionSchema.nullable().default(null),
    })
    .refine((command) => (command.sourceRequestId === null) === (command.requestVersion === null)),
  z
    .strictObject({
      kind: z.literal("reschedule"),
      ...existingAppointment,
      providerId: z.uuid(),
      locationId: z.uuid(),
      appointmentTypeId: z.uuid().nullable().default(null),
      expectedTypeVersion: versionSchema.nullable().default(null),
      start: appointmentStartSchema,
      reason: reasonSchema.nullable().default(null),
      requestVersion: versionSchema.nullable().default(null),
    })
    .refine(
      (command) => (command.appointmentTypeId === null) === (command.expectedTypeVersion === null),
    ),
  z
    .strictObject({
      kind: z.literal("cancel"),
      ...existingAppointment,
      reason: reasonSchema,
      requestVersion: versionSchema.nullable().default(null),
      callAgainOn: dateSchema.nullable().default(null),
      requestOutcome: z.enum(["call_again", "close"]).nullable().default(null),
    })
    // A request-linked cancel says what becomes of the request: a call-again date, or closed.
    .refine((command) =>
      command.requestVersion === null
        ? command.callAgainOn === null && command.requestOutcome === null
        : command.requestOutcome === "close"
          ? command.callAgainOn === null
          : command.callAgainOn !== null,
    ),
  z.strictObject({ kind: z.literal("check_in"), ...existingAppointment }),
  z.strictObject({ kind: z.literal("complete"), ...existingAppointment }),
  z.strictObject({ kind: z.literal("no_show"), ...existingAppointment }),
  z.strictObject({
    kind: z.literal("undo"),
    ...existingAppointment,
    requestVersion: versionSchema.nullable().default(null),
  }),
]);

export const appointmentCommandInputSchema = commandInput(appointmentCommandSchema);
type ReadonlyFields<T> = T extends readonly (infer Item)[]
  ? readonly ReadonlyFields<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyFields<T[Key]> }
    : T;
export type AppointmentCommandInput = ReadonlyFields<z.input<typeof appointmentCommandInputSchema>>;

const SCHEDULING_FAILURE_CODES = [
  "invalid_command",
  "unauthorized",
  "forbidden",
  "not_found",
  "unavailable",
  // Sent, with no confirmed outcome yet: sending the same command again answers with it.
  "pending",
  "stale_version",
  "idempotency_conflict",
  "schedule_in_use",
  "location_unavailable",
  "provider_unavailable",
  "type_unavailable",
  "type_changed",
  "time_unavailable",
  "patient_not_found",
  "patient_archived",
  "provider_conflict",
  "patient_conflict",
  "request_link_conflict",
  "request_already_booked",
  "request_version_required",
  "request_stale_version",
  "request_not_actionable",
  "request_follow_up_required",
  "request_undo_unavailable",
  "request_transition_rejected",
  "appointment_in_past",
  "illegal_transition",
  "undo_unavailable",
  "invalid_local_time",
  "provider_not_bookable",
  "provider_not_eligible",
  "location_closed",
  "outside_office_hours",
  "type_in_use",
  "already_closed",
  "hours_in_past",
  "last_location",
] as const;
export type SchedulingFailureCode = (typeof SCHEDULING_FAILURE_CODES)[number];
export const schedulingFailureSchema = failureSchema(SCHEDULING_FAILURE_CODES);
export const schedulingRequestSchema = z.object({
  id: z.uuid(),
  state: z.enum(REQUEST_STATES),
  version: versionSchema,
  callAgainAt: timestampSchema.nullable(),
  appointmentAt: timestampSchema.nullable(),
});
export const schedulingCommandOutcomeSchema = outcome(schedulingFailureSchema, {
  entity: z.enum([...schedulingEntitySchema.options, "appointment"]),
  id: z.uuid(),
  version: versionSchema,
  request: schedulingRequestSchema.optional(),
});

export type SchedulingCommandOutcome = z.output<typeof schedulingCommandOutcomeSchema>;
