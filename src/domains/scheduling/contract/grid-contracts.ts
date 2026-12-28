/* Calendar grid reads: the Schedule's week and day, and each staff member's remembered week
   provider. The month reads stay in read-contracts.ts. */
import { z } from "zod";

import {
  countSchema,
  dateSchema,
  outcome,
  row,
  rows,
  timestampSchema,
  versionSchema,
} from "@/platform/contract";

import {
  appointmentStatusSchema,
  appointmentTypeIconSchema,
  namedSchema,
  readAt,
  schedulingFailureSchema,
} from "./commands";

// The week and day reads share their visit, open-time and reference-type shapes.
const weekAppointmentFields = {
  id: z.uuid(),
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  status: appointmentStatusSchema.exclude(["cancelled"]),
  appointmentType: z.string(),
  appointmentTypeIcon: appointmentTypeIconSchema,
  patientName: z.string(),
  patientListName: z.string(),
};
const weekAppointmentSchema = z.object(weekAppointmentFields).readonly();
const weekRangeSchema = row({ from: timestampSchema, until: timestampSchema });
const scheduleReferenceTypeSchema = row({
  id: z.uuid(),
  name: z.string(),
  durationMinutes: z.number().int().positive(),
  version: versionSchema,
});
// An open time names the type it fits: the filtered type, or the provider's shortest eligible one.
const scheduleOpenSchema = row({
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  locationId: z.uuid(),
  locationName: z.string(),
  type: scheduleReferenceTypeSchema,
});
const weekDaySchema = row({
  date: dateSchema,
  working: z.array(weekRangeSchema).readonly(),
  appointments: z.array(weekAppointmentSchema).readonly(),
  open: z.array(scheduleOpenSchema).readonly(),
  seen: countSchema.nullable(),
  openCount: countSchema.nullable(),
});
const weekProviderSchema = row({
  id: z.uuid(),
  name: z.string(),
  days: z.array(weekDaySchema).length(7).readonly(),
});
// A practice week starts on Sunday, within the years the week read accepts.
export const weekScheduleInputSchema = z.strictObject({
  weekStart: dateSchema.refine(
    (date) => /^2[01]/.test(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 0,
  ),
  providerIds: z
    .array(z.uuid())
    .min(1)
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length)
    .readonly(),
});
export const weekScheduleOutcomeSchema = outcome(schedulingFailureSchema, {
  ...readAt,
  weekStart: dateSchema,
  activeProviderCount: countSchema,
  referenceType: scheduleReferenceTypeSchema,
  providers: z.array(weekProviderSchema).min(1).max(3).readonly(),
});
export type WeekDay = z.output<typeof weekDaySchema>;
type WeekScheduleOutcome = z.output<typeof weekScheduleOutcomeSchema>;
export type WeekSchedule = Extract<WeekScheduleOutcome, { ok: true }>;

export const weekProviderOutcomeSchema = outcome(schedulingFailureSchema, {
  providerId: z.uuid().nullable(),
  remembered: z.boolean(),
});
export const rememberWeekProviderOutcomeSchema = outcome(schedulingFailureSchema, {
  providerId: z.uuid(),
});
export type WeekProviderOutcome = z.output<typeof weekProviderOutcomeSchema>;

/* The day read: every provider working the date, each location window named, and the visits
   carry their version so the day can check a patient in or undo a booking. */
const dayProviderSchema = row({
  id: z.uuid(),
  name: z.string(),
  bookable: z.boolean(),
  working: rows({
    from: timestampSchema,
    until: timestampSchema,
    locationId: z.uuid(),
    locationName: z.string(),
  }),
  appointments: rows({ ...weekAppointmentFields, version: versionSchema }),
  open: z.array(scheduleOpenSchema).readonly(),
  seen: countSchema.nullable(),
  openCount: countSchema.nullable(),
});
export const dayScheduleDateSchema = dateSchema.refine((date) => /^2[01]/.test(date));
export const dayScheduleOutcomeSchema = outcome(schedulingFailureSchema, {
  ...readAt,
  date: dateSchema,
  activeProviderCount: countSchema,
  referenceType: scheduleReferenceTypeSchema,
  providers: z.array(dayProviderSchema).readonly(),
  off: z.array(namedSchema).readonly(),
});
export type DayProvider = z.output<typeof dayProviderSchema>;
type DayScheduleOutcome = z.output<typeof dayScheduleOutcomeSchema>;
export type DaySchedule = Extract<DayScheduleOutcome, { ok: true }>;

/* Whether a dragged appointment can land on a candidate provider, location and start. A refusal
   is an answer, not a failure: the Day view shows why while the card is over that time. */
const PLACEMENT_REFUSALS = [
  "slot_booked",
  "type_not_offered",
  "outside_hours",
  "closed_day",
  "in_past",
] as const;
export type PlacementRefusal = (typeof PLACEMENT_REFUSALS)[number];
export const canPlaceInputSchema = z.strictObject({
  appointmentId: z.uuid(),
  providerId: z.uuid(),
  locationId: z.uuid(),
  startsAt: timestampSchema,
});
export const canPlaceOutcomeSchema = z.union([
  row({
    ok: z.literal(true),
    placeable: z.literal(true),
    startsAt: timestampSchema,
    endsAt: timestampSchema,
  }),
  row({
    ok: z.literal(true),
    placeable: z.literal(false),
    refusal: z.enum(PLACEMENT_REFUSALS),
    conflictId: z.uuid().optional(),
  }),
  schedulingFailureSchema,
]);
