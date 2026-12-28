/* The Day view's Hours sheet (issue #353): one read of every bookable provider's hours on one
   practice day, the command that sets a provider's hours for that day or for that weekday from
   the day on, and its undo. All three are admin-only; the database refuses anyone else. */
import { z } from "zod";

import {
  commandInput,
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
  closeMinuteSchema,
  minuteSchema,
  openMinuteSchema,
  schedulingFailureSchema,
  weekdaySchema,
} from "./commands";
import { settingsConflictSchema } from "./settings-contracts";

const dayWindowSchema = z
  .strictObject({
    locationId: z.uuid(),
    openMinute: openMinuteSchema,
    closeMinute: closeMinuteSchema,
  })
  .refine((window) => window.closeMinute > window.openMinute)
  .readonly();
type DayWindow = z.output<typeof dayWindowSchema>;

/* A provider is in one place at a time, and two windows that touch at one office are one
   window, so the database refuses both; the shape is checked here first. */
function windowsClash(windows: readonly DayWindow[]) {
  return windows.some((a, i) =>
    windows.some(
      (b, j) =>
        i < j &&
        ((a.openMinute < b.closeMinute && b.openMinute < a.closeMinute) ||
          (a.locationId === b.locationId &&
            (a.closeMinute === b.openMinute || b.closeMinute === a.openMinute))),
    ),
  );
}

const DAY_HOURS_SCOPES = ["date", "weekday_from"] as const;
export type DayHoursScope = (typeof DAY_HOURS_SCOPES)[number];

const dayHoursCommandSchema = z
  .strictObject({
    providerId: z.uuid(),
    date: dateSchema,
    scope: z.enum(DAY_HOURS_SCOPES),
    windows: z
      .array(dayWindowSchema)
      .max(24)
      .refine((windows) => !windowsClash(windows))
      .readonly(),
    expectedVersion: versionSchema,
    dryRun: z.boolean(),
  })
  .readonly();

export const dayHoursCommandInputSchema = commandInput(dayHoursCommandSchema);
export type DayHoursCommandInput = z.input<typeof dayHoursCommandInputSchema>;

export const dayHoursUndoInputSchema = z.strictObject({
  idempotencyKey: z.uuid(),
  changeId: z.uuid(),
  expectedVersion: versionSchema,
});
export type DayHoursUndoInput = z.input<typeof dayHoursUndoInputSchema>;

const scheduleInUseSchema = row({
  ok: z.literal(false),
  code: z.literal("schedule_in_use"),
  conflicts: z.array(settingsConflictSchema).readonly(),
});

/* A change that would strand a booking is refused with the bookings it would strand, so the
   sheet can name them; every other refusal is a plain code. */
export const dayHoursCommandOutcomeSchema = z.union([
  row({
    ok: z.literal(true),
    dryRun: z.boolean(),
    entity: z.literal("provider"),
    id: z.uuid(),
    version: versionSchema,
    changeId: z.uuid().optional(),
    openCount: countSchema,
  }),
  scheduleInUseSchema,
  schedulingFailureSchema.readonly(),
]);
export type DayHoursCommandOutcome = z.output<typeof dayHoursCommandOutcomeSchema>;

export const dayHoursUndoOutcomeSchema = z.union([
  row({
    ok: z.literal(true),
    entity: z.literal("provider"),
    id: z.uuid(),
    version: versionSchema,
  }),
  scheduleInUseSchema,
  schedulingFailureSchema.readonly(),
]);
export type DayHoursUndoOutcome = z.output<typeof dayHoursUndoOutcomeSchema>;

const readWindowSchema = row({
  locationId: z.uuid(),
  openMinute: minuteSchema,
  closeMinute: minuteSchema,
});

const dayHoursLocationSchema = row({
  id: z.uuid(),
  name: z.string(),
  // Null when the office keeps no hours that weekday.
  openMinute: minuteSchema.nullable(),
  closeMinute: minuteSchema.nullable(),
  closed: z.boolean(),
});

const dayHoursBookingSchema = row({
  id: z.uuid(),
  locationId: z.uuid(),
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  status: appointmentStatusSchema,
  patientName: z.string(),
  patientListName: z.string().nullable(),
});

const dayHoursProviderSchema = row({
  id: z.uuid(),
  name: z.string(),
  version: versionSchema,
  windows: z.array(readWindowSchema).readonly(),
  weekly: z.array(readWindowSchema).readonly(),
  // The office their weekly hours use most; null for a provider with no weekly hours.
  homeLocationId: z.uuid().nullable(),
  usualWeekdays: z.array(weekdaySchema).readonly(),
  timeOff: rows({ reason: z.string(), startMinute: minuteSchema, endMinute: minuteSchema }),
  bookings: z.array(dayHoursBookingSchema).readonly(),
});

export const dayHoursOutcomeSchema = outcome(schedulingFailureSchema.readonly(), {
  observedAt: timestampSchema,
  today: dateSchema,
  date: dateSchema,
  weekday: weekdaySchema,
  locations: z.array(dayHoursLocationSchema).readonly(),
  providers: z.array(dayHoursProviderSchema).readonly(),
});
export type DayHoursOutcome = z.output<typeof dayHoursOutcomeSchema>;
export type DayHours = Extract<DayHoursOutcome, { ok: true }>;
export type DayHoursProvider = z.output<typeof dayHoursProviderSchema>;
export type DayHoursLocation = z.output<typeof dayHoursLocationSchema>;
export type DayHoursBooking = z.output<typeof dayHoursBookingSchema>;
export type DayHoursConflict = z.output<typeof settingsConflictSchema>;
