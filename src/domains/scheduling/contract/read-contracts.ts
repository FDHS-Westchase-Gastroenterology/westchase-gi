import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { appointmentTimeSchema } from "@/platform/time/time";

import {
  appointmentStatusSchema,
  countSchema,
  dateSchema,
  namedSchema,
  schedulingFailureSchema,
  schedulingRequestSchema,
  schedulingTimestampSchema,
  schedulingVersionSchema,
  visitTimingFields,
} from "./commands";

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
  ...visitTimingFields,
  reservedFrom: schedulingTimestampSchema,
  reservedUntil: schedulingTimestampSchema,
  status: appointmentStatusSchema,
  reason: z.string().nullable(),
  version: schedulingVersionSchema,
  createdAt: schedulingTimestampSchema,
  updatedAt: schedulingTimestampSchema,
});
/** What staff can do to a visit. */
export const VISIT_COMMANDS = [
  "book",
  "reschedule",
  "cancel",
  "check_in",
  "complete",
  "no_show",
  "undo",
] as const;
const appointmentChangeSchema = z.object({
  id: z.uuid(),
  version: schedulingVersionSchema,
  command: z.enum(VISIT_COMMANDS),
  before: appointmentSchema.nullable(),
  after: appointmentSchema,
  compensatesChangeId: z.uuid().nullable(),
  // Null for someone who has no account here, whose address is all their work kept.
  actor: z.object({ id: z.uuid().nullable(), email: z.string() }),
  occurredAt: schedulingTimestampSchema,
  requestChange: z
    .object({
      requestId: z.uuid(),
      before: schedulingRequestSchema.omit({ id: true, version: true }),
      afterVersion: schedulingVersionSchema,
      transitionId: z.uuid(),
    })
    .nullable(),
});
export const appointmentReadOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    observedAt: schedulingTimestampSchema,
    appointment: appointmentSchema.extend({
      patientName: z.string(),
      patientPhone: z.string().nullable(),
      providerName: z.string(),
      locationName: z.string(),
      appointmentTypeName: z.string(),
    }),
    request: schedulingRequestSchema.nullable(),
    history: z.object({ items: z.array(appointmentChangeSchema), total: countSchema }),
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
export const appointmentAvailabilityOutcomeSchema = z.union([
  z.object({
    ok: z.literal(true),
    observedAt: schedulingTimestampSchema,
    date: dateSchema,
    timeZone: z.literal("America/New_York"),
    appointmentTypeId: z.uuid(),
    expectedTypeVersion: schedulingVersionSchema,
    ...visitTimingFields,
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

// A practice month, YYYY-MM, within the years the summary reads.
export const monthSchema = z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/);
const dayBase = { date: dateSchema };
const appointmentTypeSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    version: schedulingVersionSchema,
    ...visitTimingFields,
  })
  .readonly();
const monthSummaryProviderSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    locations: z.array(z.string()).readonly(),
    open: countSchema,
    firstOpen: z.array(schedulingTimestampSchema).max(2).readonly(),
  })
  .readonly();
const monthSummaryDaySchema = z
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
      seen: countSchema,
    }),
    z.object({
      ...dayBase,
      status: z.enum(["open", "full"]),
      open: countSchema,
      bookedShare: z.number().min(0).max(1),
      seen: z.null(),
      booked: countSchema,
      capacity: countSchema,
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
      referenceType: appointmentTypeSummarySchema,
      days: z.array(monthSummaryDaySchema).min(28).max(31).readonly(),
    })
    .readonly(),
  schedulingFailureSchema,
]);
export type MonthSummaryDay = z.output<typeof monthSummaryDaySchema>;
type MonthSummaryOutcome = z.output<typeof monthSummaryOutcomeSchema>;
export type MonthSummary = Extract<MonthSummaryOutcome, { ok: true }>;

export const monthAvailabilityInputSchema = z.strictObject({
  month: monthSchema,
  appointmentTypeId: z.uuid(),
  location: z.enum(REQUEST_LOCATIONS),
  patientId: z.uuid().nullable(),
});

const MONTH_AVAILABILITY_REASONS = ["booked_out", "no_hours", "time_off"] as const;
const monthAvailabilityEntrySchema = z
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
    booked: countSchema,
    capacity: countSchema,
    reason: z.enum(MONTH_AVAILABILITY_REASONS).nullable(),
  })
  .readonly();
const monthAvailabilityDaySchema = z
  .object({
    date: dateSchema,
    past: z.boolean(),
    open: countSchema,
    booked: countSchema,
    capacity: countSchema,
    providers: z.array(monthAvailabilityEntrySchema).readonly(),
  })
  .readonly();
export const monthAvailabilityOutcomeSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      observedAt: schedulingTimestampSchema,
      today: dateSchema,
      month: z.string(),
      timeZone: z.literal("America/New_York"),
      appointmentType: appointmentTypeSummarySchema,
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
export type MonthAvailabilityDay = z.output<typeof monthAvailabilityDaySchema>;
type MonthAvailabilityOutcome = z.output<typeof monthAvailabilityOutcomeSchema>;
export type MonthAvailability = Extract<MonthAvailabilityOutcome, { ok: true }>;
