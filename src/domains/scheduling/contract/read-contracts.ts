import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import {
  countSchema,
  dateSchema,
  outcome,
  personSchema,
  row,
  rows,
  timestampSchema,
  versionSchema,
} from "@/platform/contract";
import { appointmentTimeSchema, PRACTICE_TIME_ZONE } from "@/platform/time/time";

import {
  appointmentStatusSchema,
  namedSchema,
  readAt,
  schedulingFailureSchema,
  schedulingRequestSchema,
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
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  ...visitTimingFields,
  reservedFrom: timestampSchema,
  reservedUntil: timestampSchema,
  status: appointmentStatusSchema,
  reason: z.string().nullable(),
  version: versionSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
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
  version: versionSchema,
  command: z.enum(VISIT_COMMANDS),
  before: appointmentSchema.nullable(),
  after: appointmentSchema,
  compensatesChangeId: z.uuid().nullable(),
  // Null for someone who has no account here, whose address is all their work kept.
  actor: personSchema,
  occurredAt: timestampSchema,
  requestChange: z
    .object({
      requestId: z.uuid(),
      before: schedulingRequestSchema.omit({ id: true, version: true }),
      afterVersion: versionSchema,
      transitionId: z.uuid(),
    })
    .nullable(),
});
const appointmentReadOutcomeSchema = outcome(schedulingFailureSchema, {
  observedAt: timestampSchema,
  appointment: appointmentSchema.extend({
    patientName: z.string(),
    patientPhone: z.string().nullable(),
    providerName: z.string(),
    locationName: z.string(),
    appointmentTypeName: z.string(),
  }),
  request: schedulingRequestSchema.nullable(),
  history: z.object({ items: z.array(appointmentChangeSchema), total: countSchema }),
  undo: z.object({ changeId: z.uuid(), expiresAt: timestampSchema }).nullable(),
});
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
export const appointmentAvailabilityOutcomeSchema = outcome(schedulingFailureSchema, {
  observedAt: timestampSchema,
  date: dateSchema,
  timeZone: z.literal(PRACTICE_TIME_ZONE),
  appointmentTypeId: z.uuid(),
  expectedTypeVersion: versionSchema,
  ...visitTimingFields,
  preservesBookedDuration: z.boolean(),
  patientChecked: z.boolean(),
  slots: z.array(
    z.object({
      startsAt: timestampSchema,
      endsAt: timestampSchema,
      time: appointmentTimeSchema,
    }),
  ),
});

// A practice month, YYYY-MM, within the years the summary reads.
export const monthSchema = z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/);
const dayBase = { date: dateSchema };
const appointmentTypeSummarySchema = row({
  id: z.uuid(),
  name: z.string(),
  version: versionSchema,
  ...visitTimingFields,
});
const monthSummaryProviderSchema = row({
  id: z.uuid(),
  name: z.string(),
  locations: z.array(z.string()).readonly(),
  open: countSchema,
  firstOpen: z.array(timestampSchema).max(2).readonly(),
});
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
export const monthSummaryOutcomeSchema = outcome(schedulingFailureSchema, {
  ...readAt,
  month: z.string(),
  referenceType: appointmentTypeSummarySchema,
  days: z.array(monthSummaryDaySchema).min(28).max(31).readonly(),
});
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
const monthAvailabilityEntrySchema = row({
  providerId: z.uuid(),
  providerName: z.string(),
  locationId: z.uuid().nullable(),
  locationName: z.string().nullable(),
  open: rows({ startsAt: timestampSchema, time: appointmentTimeSchema }),
  booked: countSchema,
  capacity: countSchema,
  reason: z.enum(MONTH_AVAILABILITY_REASONS).nullable(),
});
const monthAvailabilityDaySchema = row({
  date: dateSchema,
  past: z.boolean(),
  open: countSchema,
  booked: countSchema,
  capacity: countSchema,
  providers: z.array(monthAvailabilityEntrySchema).readonly(),
});
export const monthAvailabilityOutcomeSchema = outcome(schedulingFailureSchema, {
  ...readAt,
  month: z.string(),
  appointmentType: appointmentTypeSummarySchema,
  locations: z
    .array(row({ id: z.uuid(), name: z.string(), requestLocation: z.enum(["tampa", "lutz"]) }))
    .min(1)
    .readonly(),
  providers: rows({ id: z.uuid(), name: z.string(), locations: z.array(namedSchema).readonly() }),
  days: z.array(monthAvailabilityDaySchema).min(28).max(31).readonly(),
});
export type MonthAvailabilityReason = (typeof MONTH_AVAILABILITY_REASONS)[number];
export type MonthAvailabilityDay = z.output<typeof monthAvailabilityDaySchema>;
type MonthAvailabilityOutcome = z.output<typeof monthAvailabilityOutcomeSchema>;
export type MonthAvailability = Extract<MonthAvailabilityOutcome, { ok: true }>;
