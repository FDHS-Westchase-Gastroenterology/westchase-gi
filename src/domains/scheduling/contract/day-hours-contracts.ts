/* The Day view's Hours sheet (issue #353): one read of every bookable provider's hours on one
   practice day, the command that sets a provider's hours for that day or for that weekday from
   the day on, and its undo. All three are admin-only; the database refuses anyone else. */
import { z } from "zod";

import { commandInput, countSchema, dateSchema, row, versionSchema } from "@/platform/contract";

import { closeMinuteSchema, openMinuteSchema, schedulingFailureSchema } from "./commands";
import type { AppointmentStatus, SchedulingFailure } from "./commands";
import { settingsConflictSchema } from "./settings-contracts";
import type { SettingsConflict } from "./settings-contracts";

const dayWindowSchema = z
  .strictObject({
    locationId: z.uuid(),
    openMinute: openMinuteSchema,
    closeMinute: closeMinuteSchema,
  })
  .refine((window) => window.closeMinute > window.openMinute)
  .readonly();
type DayWindow = z.output<typeof dayWindowSchema>;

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

interface DayHoursWindow {
  readonly locationId: string;
  readonly openMinute: number;
  readonly closeMinute: number;
}

export interface DayHoursLocation {
  readonly id: string;
  readonly name: string;
  readonly openMinute: number | null;
  readonly closeMinute: number | null;
  readonly closed: boolean;
}

export interface DayHoursBooking {
  readonly id: string;
  readonly locationId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: AppointmentStatus;
  readonly patientName: string;
  readonly patientListName: string | null;
}

export interface DayHoursProvider {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly windows: readonly DayHoursWindow[];
  readonly weekly: readonly DayHoursWindow[];
  readonly homeLocationId: string | null;
  readonly usualWeekdays: readonly number[];
  readonly timeOff: readonly {
    readonly reason: string;
    readonly startMinute: number;
    readonly endMinute: number;
  }[];
  readonly bookings: readonly DayHoursBooking[];
}

export interface DayHours {
  readonly ok: true;
  readonly observedAt: string;
  readonly today: string;
  readonly date: string;
  readonly weekday: number;
  readonly locations: readonly DayHoursLocation[];
  readonly providers: readonly DayHoursProvider[];
}

export type DayHoursOutcome = DayHours | SchedulingFailure;
export type DayHoursConflict = SettingsConflict;
