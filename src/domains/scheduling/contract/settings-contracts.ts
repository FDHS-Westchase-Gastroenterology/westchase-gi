/* The Settings window's scheduling facts (issue #352): one read of every provider, appointment
   type and location it shows, and the granular commands it applies as staff make each change.
   The commands are admin-only; the database refuses anyone else. */
import { z } from "zod";

import {
  commandInput,
  dateSchema,
  row,
  rows,
  timestampSchema,
  versionSchema,
} from "@/platform/contract";

import {
  appointmentTypeIconSchema,
  closeMinuteSchema,
  openMinuteSchema,
  quarterMinuteSchema,
  schedulingEntitySchema,
  schedulingFailureSchema,
  weekdaySchema,
} from "./commands";
import type { AppointmentTypeIcon, ReadAt, SchedulingFailure, VisitTiming } from "./commands";

export const TIME_OFF_REASONS = ["personal", "conference", "holiday"] as const;
export type TimeOffReason = (typeof TIME_OFF_REASONS)[number];

const nameSchema = z.string().trim().min(1).max(120);
const credentialsSchema = z.string().trim().min(1).max(120).nullable();

function windowsOverlap(
  hours: readonly Readonly<{ weekday: number; openMinute: number; closeMinute: number }>[],
) {
  return hours.some((a, i) =>
    hours.some(
      (b, j) =>
        i < j &&
        a.weekday === b.weekday &&
        a.openMinute < b.closeMinute &&
        b.openMinute < a.closeMinute,
    ),
  );
}

/* A window on office hours takes its office's hours for that weekday from the server, and is
   the only window that day. */
const weeklyWindowSchema = z
  .strictObject({
    locationId: z.uuid(),
    weekday: weekdaySchema,
    openMinute: openMinuteSchema,
    closeMinute: closeMinuteSchema,
    followsOffice: z.boolean().default(false),
  })
  .refine((window) => window.closeMinute > window.openMinute)
  .readonly();
// A provider is in one place at a time, so one weekday's windows never overlap.
const weeklyHoursSchema = z
  .array(weeklyWindowSchema)
  .max(50)
  .refine((hours) => !windowsOverlap(hours))
  .refine((hours) =>
    hours.every(
      (window, index) =>
        !window.followsOffice ||
        hours.every((other, at) => at === index || other.weekday !== window.weekday),
    ),
  )
  .readonly();
const officeDaySchema = z
  .strictObject({
    weekday: weekdaySchema,
    openMinute: openMinuteSchema,
    closeMinute: closeMinuteSchema,
  })
  .refine((day) => day.closeMinute > day.openMinute)
  .readonly();

/* How far apart the schedule offers openings: one booking per hour unless an admin chooses a
   finer grid. A type longer than the interval still keeps its own time. */
/* The practice's booking interval: whole quarter hours, because openings are found on the
   schedule's 15-minute grid, from a quarter hour to a full working day. */
const BOOKING_INTERVAL_MINUTES = { min: 15, max: 480, step: 15 } as const;
const bookingIntervalSchema = quarterMinuteSchema.pipe(
  z.number().min(BOOKING_INTERVAL_MINUTES.min).max(BOOKING_INTERVAL_MINUTES.max),
);

/* `expectedVersion` is the version of the part a command changes: a provider's profile, hours or
   types, an office's details, a type, or the practice. Time off and closed days are rows of
   their own and carry none. */
const existing = { id: z.uuid(), expectedVersion: versionSchema };
const settingsCommandSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("add_provider"),
      name: nameSchema,
      credentials: credentialsSchema,
      hours: weeklyHoursSchema,
    }),
    z.strictObject({
      kind: z.literal("set_provider_profile"),
      ...existing,
      name: nameSchema,
      credentials: credentialsSchema,
      bookable: z.boolean(),
    }),
    z.strictObject({ kind: z.literal("retire_provider"), ...existing }),
    z.strictObject({ kind: z.literal("restore_provider"), ...existing }),
    z.strictObject({
      kind: z.literal("set_provider_weekly_hours"),
      ...existing,
      startsOn: dateSchema,
      hours: weeklyHoursSchema,
      keepBooked: z.boolean(),
      dryRun: z.boolean(),
    }),
    z
      .strictObject({
        kind: z.literal("add_time_off"),
        id: z.uuid(),
        startsOn: dateSchema,
        endsOn: dateSchema,
        allDay: z.boolean(),
        startMinute: openMinuteSchema.nullable(),
        endMinute: closeMinuteSchema.nullable(),
        reason: z.enum(TIME_OFF_REASONS),
        dryRun: z.boolean(),
      })
      .refine((command) =>
        command.allDay
          ? command.startMinute === null && command.endMinute === null
          : command.startsOn === command.endsOn &&
            command.startMinute !== null &&
            command.endMinute !== null &&
            command.endMinute > command.startMinute,
      )
      .refine((command) => command.endsOn >= command.startsOn),
    z.strictObject({ kind: z.literal("remove_time_off"), id: z.uuid(), timeOffId: z.uuid() }),
    z.strictObject({
      kind: z.literal("set_provider_types"),
      ...existing,
      typeIds: z.array(z.uuid()).max(100).readonly(),
    }),
    z
      .strictObject({
        kind: z.literal("save_appointment_type"),
        id: z.uuid().nullable(),
        expectedVersion: versionSchema.nullable(),
        name: nameSchema,
        durationMinutes: z.number().int().min(1).max(1440),
        bufferBeforeMinutes: z.number().int().min(0).max(720),
        bufferAfterMinutes: z.number().int().min(0).max(720),
        icon: appointmentTypeIconSchema,
        description: z.string().trim().min(1).max(200).nullable(),
        providerIds: z.array(z.uuid()).max(100).readonly(),
      })
      .refine((command) => (command.id === null) === (command.expectedVersion === null)),
    z.strictObject({
      kind: z.literal("reorder_appointment_types"),
      ...existing,
      position: z.number().int().positive().max(1000),
    }),
    z.strictObject({
      kind: z.literal("set_appointment_type_active"),
      ...existing,
      active: z.boolean(),
    }),
    z.strictObject({ kind: z.literal("delete_appointment_type"), ...existing }),
    z.strictObject({
      kind: z.literal("save_location_details"),
      ...existing,
      name: nameSchema,
      street: z.string().trim().min(1).max(200),
      city: z.string().trim().min(1).max(120),
      region: z.string().trim().min(1).max(60),
      postal: z.string().regex(/^\d{5}(-\d{4})?$/),
      mapsQuery: z.string().trim().min(1).max(300),
      hours: z
        .array(officeDaySchema)
        .min(1)
        .max(7)
        .refine((hours) => new Set(hours.map((day) => day.weekday)).size === hours.length)
        .readonly(),
      keepBooked: z.boolean(),
      dryRun: z.boolean(),
    }),
    z.strictObject({ kind: z.literal("retire_location"), ...existing }),
    z.strictObject({ kind: z.literal("restore_location"), ...existing }),
    z
      .strictObject({
        kind: z.literal("add_location_closure"),
        id: z.uuid(),
        closedOn: dateSchema,
        closedThrough: dateSchema,
        note: z.string().trim().min(1).max(120).nullable(),
        dryRun: z.boolean(),
      })
      .refine((command) => command.closedThrough >= command.closedOn),
    z.strictObject({
      kind: z.literal("remove_location_closure"),
      id: z.uuid(),
      closureIds: z.array(z.uuid()).min(1).max(61).readonly(),
    }),
    z.strictObject({
      kind: z.literal("set_booking_interval"),
      ...existing,
      minutes: bookingIntervalSchema,
    }),
  ])
  .readonly();
export type SettingsCommand = z.input<typeof settingsCommandSchema>;

export const schedulingSettingsCommandInputSchema = commandInput(settingsCommandSchema);
export type SchedulingSettingsCommandInput = z.input<typeof schedulingSettingsCommandInputSchema>;

/* A booked appointment a change would leave outside its provider's hours, on a closed day or in
   time off. No change cancels one: it stays booked until staff choose a new time. */
const conflictFields = {
  id: z.uuid(),
  version: versionSchema,
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  date: dateSchema,
  appointmentType: z.string(),
  appointmentTypeIcon: appointmentTypeIconSchema,
  locationName: z.string().optional(),
  providerName: z.string().optional(),
  patientName: z.string(),
  patientListName: z.string(),
};
export const settingsConflictSchema = row(conflictFields);
export type SettingsConflict = z.output<typeof settingsConflictSchema>;

export type NewTimeReason = "outside_hours" | "time_off" | "office_closed";
export interface NeedsNewTime extends SettingsConflict {
  readonly providerId: string;
  readonly providerName: string;
  readonly locationId: string;
  readonly locationName: string;
  readonly reason: NewTimeReason;
}

/* The providers whose hours an office change moved, and on which weekdays. */
const adjustedSchema = rows({
  providerId: z.uuid(),
  providerName: z.string(),
  weekdays: z.array(weekdaySchema).readonly(),
});
export type SettingsAdjusted = z.output<typeof adjustedSchema>;

export const settingsCommandOutcomeSchema = z.union([
  row({
    ok: z.literal(true),
    entity: z.enum([...schedulingEntitySchema.options, "practice"]),
    id: z.uuid(),
    version: versionSchema,
    dryRun: z.literal(true).optional(),
    conflicts: z.array(settingsConflictSchema).readonly().optional(),
    adjusted: adjustedSchema.optional(),
  }),
  schedulingFailureSchema
    .extend({
      conflicts: z.array(settingsConflictSchema).readonly().optional(),
      adjusted: adjustedSchema.optional(),
    })
    .readonly(),
]);
export type SettingsCommandOutcome = z.output<typeof settingsCommandOutcomeSchema>;

export interface SettingsProvider {
  readonly id: string;
  readonly name: string;
  readonly credentials: string | null;
  readonly bookable: boolean;
  readonly version: string;
  readonly profileVersion: string;
  readonly hoursVersion: string;
  readonly typesVersion: string;
  readonly sortOrder: number;
  readonly hours: readonly {
    readonly id: string;
    readonly locationId: string;
    readonly weekday: number;
    readonly openMinute: number;
    readonly closeMinute: number;
    readonly validFrom: string;
    readonly validTo: string | null;
    readonly followsOffice: boolean;
  }[];
  readonly timeOff: readonly {
    readonly id: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly locationId: string | null;
    readonly reason: TimeOffReason | null;
    readonly allDay: boolean;
  }[];
  readonly typeIds: readonly string[];
}

export interface SettingsType extends VisitTiming {
  readonly id: string;
  readonly name: string;
  readonly icon: AppointmentTypeIcon;
  readonly description: string | null;
  readonly active: boolean;
  readonly version: string;
  readonly sortOrder: number;
  readonly providerIds: readonly string[];
  readonly used: boolean;
}

export interface SettingsLocation {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly detailsVersion: string;
  readonly street: string | null;
  readonly city: string | null;
  readonly region: string | null;
  readonly postal: string | null;
  readonly mapsQuery: string | null;
  readonly requestLocation: "tampa" | "lutz" | null;
  readonly hours: readonly {
    readonly weekday: number;
    readonly openMinute: number;
    readonly closeMinute: number;
  }[];
  readonly closures: readonly {
    readonly id: string;
    readonly closedOn: string;
    readonly note: string | null;
  }[];
  readonly providerIds: readonly string[];
}

export interface SchedulingSettings extends ReadAt {
  readonly ok: true;
  readonly canEdit: boolean;
  readonly practice: {
    readonly id: string;
    readonly bookingIntervalMinutes: number;
    readonly version: string;
  };
  readonly providers: readonly SettingsProvider[];
  readonly retiredProviders: readonly {
    readonly id: string;
    readonly name: string;
    readonly credentials: string | null;
    readonly profileVersion: string;
  }[];
  readonly types: readonly SettingsType[];
  readonly locations: readonly SettingsLocation[];
  readonly retiredLocations: readonly {
    readonly id: string;
    readonly name: string;
    readonly detailsVersion: string;
  }[];
  readonly needsNewTime: readonly NeedsNewTime[];
}

export type SchedulingSettingsOutcome = SchedulingSettings | SchedulingFailure;
