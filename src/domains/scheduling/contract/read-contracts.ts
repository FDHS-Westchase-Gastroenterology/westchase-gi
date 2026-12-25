import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { appointmentTimeSchema } from "@/platform/time/time";

import {
  appointmentStatusSchema,
  appointmentTypeIconSchema,
  providerExceptionSchema,
  providerHoursSchema,
  schedulingFailureSchema,
  schedulingRequestSchema,
  schedulingTimestampSchema,
  schedulingVersionSchema,
  dateSchema,
} from "./commands";

export const schedulingSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  active: z.boolean(),
  version: schedulingVersionSchema,
  createdAt: schedulingTimestampSchema,
  updatedAt: schedulingTimestampSchema,
});
export const appointmentTypeSchema = schedulingSummarySchema.extend({
  durationMinutes: z.number().int().positive(),
  bufferBeforeMinutes: z.number().int().nonnegative(),
  bufferAfterMinutes: z.number().int().nonnegative(),
  // Booking order and icon; null in a change recorded before types had them.
  sortOrder: z.number().int().positive().nullable(),
  icon: appointmentTypeIconSchema.nullable(),
});
export const providerScheduleSchema = z.object({
  provider: schedulingSummarySchema,
  hours: z.array(providerHoursSchema),
  exceptions: z.array(providerExceptionSchema),
});
export const appointmentSchema = z.object({
  id: z.uuid(),
  patientId: z.uuid(),
  providerId: z.uuid(),
  locationId: z.uuid(),
  appointmentTypeId: z.uuid(),
  sourceRequestId: z.uuid().nullable(),
  requestWorkflowManaged: z.boolean(),
  startsAt: schedulingTimestampSchema,
  endsAt: schedulingTimestampSchema,
  durationMinutes: z.number().int().positive(),
  bufferBeforeMinutes: z.number().int().nonnegative(),
  bufferAfterMinutes: z.number().int().nonnegative(),
  reservedFrom: schedulingTimestampSchema,
  reservedUntil: schedulingTimestampSchema,
  status: appointmentStatusSchema,
  reason: z.string().nullable(),
  version: schedulingVersionSchema,
  createdAt: schedulingTimestampSchema,
  updatedAt: schedulingTimestampSchema,
});
export const namedAppointmentSchema = appointmentSchema.extend({
  patientName: z.string(),
  providerName: z.string(),
  locationName: z.string(),
  appointmentTypeName: z.string(),
});
export const schedulingChangeCommandSchema = z.enum([
  "save_provider",
  "save_location",
  "save_appointment_type",
  "book",
  "reschedule",
  "cancel",
  "check_in",
  "complete",
  "no_show",
  "undo",
  "add_provider",
  "set_provider_profile",
  "set_provider_weekly_hours",
  "add_time_off",
  "remove_time_off",
  "set_provider_types",
  "reorder_appointment_types",
  "set_appointment_type_active",
  "delete_appointment_type",
  "save_location_details",
  "add_location_closure",
  "remove_location_closure",
  "set_provider_day_hours",
  "set_booking_interval",
]);
const snapshotSchema = z.union([
  providerScheduleSchema,
  appointmentTypeSchema,
  appointmentSchema,
  schedulingSummarySchema,
]);
export const schedulingChangeSchema = z.object({
  id: z.uuid(),
  version: schedulingVersionSchema,
  command: schedulingChangeCommandSchema,
  before: snapshotSchema.nullable(),
  after: snapshotSchema,
  compensatesChangeId: z.uuid().nullable(),
  actor: z.object({ id: z.uuid(), email: z.string() }),
  occurredAt: schedulingTimestampSchema,
  requestChange: z
    .object({
      requestId: z.uuid().nullable(),
      before: schedulingRequestSchema.omit({ id: true, version: true }),
      afterVersion: schedulingVersionSchema,
      transitionId: z.uuid().nullable(),
    })
    .nullable(),
});
export const schedulingHistorySchema = z.object({
  items: z.array(schedulingChangeSchema),
  total: z.number().int().nonnegative(),
  nextVersion: schedulingVersionSchema.nullable(),
});
const catalogPage = {
  ok: z.literal(true),
  total: z.number().int().nonnegative(),
  next: z.object({ name: z.string(), id: z.uuid() }).nullable(),
};
export const providerCatalogOutcomeSchema = z.union([
  z.object({
    ...catalogPage,
    entity: z.literal("provider"),
    items: z.array(schedulingSummarySchema),
  }),
  schedulingFailureSchema,
]);
export const typeCatalogOutcomeSchema = z.union([
  z.object({
    ...catalogPage,
    entity: z.literal("appointment_type"),
    items: z.array(appointmentTypeSchema),
  }),
  schedulingFailureSchema,
]);
export type ProviderCatalogOutcome = z.output<typeof providerCatalogOutcomeSchema>;
export type TypeCatalogOutcome = z.output<typeof typeCatalogOutcomeSchema>;
export const appointmentReadOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    observedAt: schedulingTimestampSchema,
    appointment: namedAppointmentSchema.extend({ patientPhone: z.string().nullable() }),
    request: schedulingRequestSchema.nullable(),
    history: schedulingHistorySchema,
    undo: z.object({ changeId: z.uuid(), expiresAt: schedulingTimestampSchema }).nullable(),
  }),
  schedulingFailureSchema,
]);
export type AppointmentReadOutcome = z.output<typeof appointmentReadOutcomeSchema>;

/* One day's open starts at a provider and office: for booking a type, or for moving an
   appointment, which keeps its booked duration. */
export const appointmentAvailabilityInputSchema = z
  .strictObject({
    providerId: z.uuid(),
    locationId: z.uuid(),
    date: dateSchema,
    appointmentTypeId: z.uuid().nullable(),
    appointmentId: z.uuid().nullable(),
  })
  .refine((input) => input.appointmentTypeId !== null || input.appointmentId !== null);
export type AppointmentAvailabilityInput = Readonly<
  z.input<typeof appointmentAvailabilityInputSchema>
>;
export const appointmentAvailabilityOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    observedAt: schedulingTimestampSchema,
    date: dateSchema,
    timeZone: z.literal("America/New_York"),
    appointmentTypeId: z.uuid(),
    expectedTypeVersion: schedulingVersionSchema,
    durationMinutes: z.number().int().positive(),
    bufferBeforeMinutes: z.number().int().nonnegative(),
    bufferAfterMinutes: z.number().int().nonnegative(),
    preservesBookedDuration: z.boolean(),
    patientChecked: z.boolean(),
    slots: z.array(
      z.object({
        startsAt: schedulingTimestampSchema,
        endsAt: schedulingTimestampSchema,
        time: appointmentTimeSchema,
      }),
    ),
  }),
  schedulingFailureSchema,
]);
export type AppointmentAvailabilityOutcome = z.output<typeof appointmentAvailabilityOutcomeSchema>;

// A practice month, YYYY-MM, within the years the summary reads.
export const monthSchema = z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/);
const dayBase = { date: dateSchema };
const count = z.number().int().nonnegative();
export const monthSummaryProviderSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    locations: z.array(z.string()).readonly(),
    open: count,
    firstOpen: z.array(schedulingTimestampSchema).max(2).readonly(),
  })
  .readonly();
export const monthSummaryDaySchema = z
  .discriminatedUnion("status", [
    z.object({
      ...dayBase,
      status: z.literal("closed"),
      open: z.null(),
      bookedShare: z.null(),
      seen: z.null(),
    }),
    z.object({
      ...dayBase,
      status: z.literal("past"),
      open: z.null(),
      bookedShare: z.null(),
      seen: count,
    }),
    z.object({
      ...dayBase,
      status: z.enum(["open", "full"]),
      open: count,
      bookedShare: z.number().min(0).max(1),
      seen: z.null(),
      booked: count,
      capacity: count,
      providers: z.array(monthSummaryProviderSchema).readonly(),
    }),
  ])
  .readonly();
export const monthSummaryOutcomeSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      observedAt: schedulingTimestampSchema,
      today: dateSchema,
      month: z.string(),
      timeZone: z.literal("America/New_York"),
      referenceType: z
        .object({
          id: z.uuid(),
          name: z.string(),
          durationMinutes: z.number().int().positive(),
          bufferBeforeMinutes: z.number().int().nonnegative(),
          bufferAfterMinutes: z.number().int().nonnegative(),
          version: schedulingVersionSchema,
        })
        .readonly(),
      days: z.array(monthSummaryDaySchema).min(28).max(31).readonly(),
    })
    .readonly(),
  schedulingFailureSchema,
]);
export type MonthSummaryDay = z.output<typeof monthSummaryDaySchema>;
export type MonthSummaryOutcome = z.output<typeof monthSummaryOutcomeSchema>;
export type MonthSummary = Extract<MonthSummaryOutcome, { ok: true }>;

export const monthAvailabilityInputSchema = z.strictObject({
  month: monthSchema,
  appointmentTypeId: z.uuid(),
  location: z.enum(REQUEST_LOCATIONS),
  patientId: z.uuid().nullable(),
});
export type MonthAvailabilityInput = Readonly<z.input<typeof monthAvailabilityInputSchema>>;

export const MONTH_AVAILABILITY_REASONS = ["booked_out", "no_hours", "time_off"] as const;
export const monthAvailabilityEntrySchema = z
  .object({
    providerId: z.uuid(),
    providerName: z.string(),
    locationId: z.uuid().nullable(),
    locationName: z.string().nullable(),
    open: z
      .array(
        z.object({ startsAt: schedulingTimestampSchema, time: appointmentTimeSchema }).readonly(),
      )
      .readonly(),
    booked: count,
    capacity: count,
    reason: z.enum(MONTH_AVAILABILITY_REASONS).nullable(),
  })
  .readonly();
export const monthAvailabilityDaySchema = z
  .object({
    date: dateSchema,
    past: z.boolean(),
    open: count,
    booked: count,
    capacity: count,
    providers: z.array(monthAvailabilityEntrySchema).readonly(),
  })
  .readonly();
const namedSchema = z.object({ id: z.uuid(), name: z.string() }).readonly();
export const monthAvailabilityOutcomeSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      observedAt: schedulingTimestampSchema,
      today: dateSchema,
      month: z.string(),
      timeZone: z.literal("America/New_York"),
      appointmentType: z
        .object({
          id: z.uuid(),
          name: z.string(),
          version: schedulingVersionSchema,
          durationMinutes: z.number().int().positive(),
          bufferBeforeMinutes: z.number().int().nonnegative(),
          bufferAfterMinutes: z.number().int().nonnegative(),
        })
        .readonly(),
      locations: z
        .array(
          z
            .object({ id: z.uuid(), name: z.string(), requestLocation: z.enum(["tampa", "lutz"]) })
            .readonly(),
        )
        .min(1)
        .readonly(),
      providers: z
        .array(
          z
            .object({ id: z.uuid(), name: z.string(), locations: z.array(namedSchema).readonly() })
            .readonly(),
        )
        .readonly(),
      days: z.array(monthAvailabilityDaySchema).min(28).max(31).readonly(),
    })
    .readonly(),
  schedulingFailureSchema,
]);
export type MonthAvailabilityReason = (typeof MONTH_AVAILABILITY_REASONS)[number];
export type MonthAvailabilityEntry = z.output<typeof monthAvailabilityEntrySchema>;
export type MonthAvailabilityDay = z.output<typeof monthAvailabilityDaySchema>;
export type MonthAvailabilityOutcome = z.output<typeof monthAvailabilityOutcomeSchema>;
export type MonthAvailability = Extract<MonthAvailabilityOutcome, { ok: true }>;
