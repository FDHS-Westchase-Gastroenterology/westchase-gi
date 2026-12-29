/* Calendar grid reads: the Schedule's week and day, and each staff member's remembered week
   provider. The month reads stay in read-contracts.ts. */
import { z } from "zod";

import { dateSchema, timestampSchema } from "@/platform/contract";

import type {
  AppointmentStatus,
  AppointmentTypeIcon,
  Named,
  ReadAt,
  ScheduleReferenceType,
  SchedulingFailure,
  SchedulingReadOutcome,
} from "./commands";

export interface GridVisitType extends ScheduleReferenceType {
  readonly bufferBeforeMinutes: number;
  readonly bufferAfterMinutes: number;
}

export interface WeekAppointment {
  readonly id: string;
  readonly version: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: Exclude<AppointmentStatus, "cancelled">;
  readonly typeId: string;
  readonly locationId: string;
  readonly bufferBeforeMinutes: number;
  readonly bufferAfterMinutes: number;
  readonly requestVersion: string | null;
  readonly appointmentType: string;
  readonly appointmentTypeIcon: AppointmentTypeIcon;
  readonly patientName: string;
  readonly patientListName: string;
}

interface WeekRange {
  readonly from: string;
  readonly until: string;
  readonly locationId: string;
}

interface ScheduleOpen {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly locationId: string;
  readonly locationName: string;
  readonly type: ScheduleReferenceType;
}

export interface WeekDay {
  readonly date: string;
  readonly working: readonly WeekRange[];
  readonly appointments: readonly WeekAppointment[];
  readonly open: readonly ScheduleOpen[];
  readonly seen: number | null;
  readonly openCount: number | null;
}

interface WeekProvider extends Named {
  readonly bookable: boolean;
  readonly typeIds: readonly string[];
  readonly days: readonly WeekDay[];
}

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

export interface WeekSchedule extends ReadAt {
  readonly ok: true;
  readonly weekStart: string;
  readonly activeProviderCount: number;
  readonly referenceType: ScheduleReferenceType;
  readonly types: readonly GridVisitType[];
  readonly providers: readonly WeekProvider[];
}
export type WeekScheduleOutcome = WeekSchedule | SchedulingFailure;

export type WeekProviderOutcome = SchedulingReadOutcome<{
  readonly providerId: string | null;
  readonly remembered: boolean;
}>;
export type RememberWeekProviderOutcome = SchedulingReadOutcome<{ readonly providerId: string }>;

export interface DayProvider extends Named {
  readonly bookable: boolean;
  readonly typeIds: readonly string[];
  readonly working: readonly (WeekRange & {
    readonly locationName: string;
  })[];
  readonly appointments: readonly WeekAppointment[];
  readonly open: readonly ScheduleOpen[];
  readonly seen: number | null;
  readonly openCount: number | null;
}

export const dayScheduleDateSchema = dateSchema.refine((date) => /^2[01]/.test(date));

export interface DaySchedule extends ReadAt {
  readonly ok: true;
  readonly date: string;
  readonly activeProviderCount: number;
  readonly referenceType: ScheduleReferenceType;
  readonly types: readonly GridVisitType[];
  readonly providers: readonly DayProvider[];
  readonly off: readonly Named[];
}
export type DayScheduleOutcome = DaySchedule | SchedulingFailure;

export type PlacementRefusal =
  | "slot_booked"
  | "type_not_offered"
  | "outside_hours"
  | "closed_day"
  | "in_past";

export const canPlaceInputSchema = z.strictObject({
  appointmentId: z.uuid(),
  providerId: z.uuid(),
  locationId: z.uuid(),
  startsAt: timestampSchema,
});

export type CanPlaceOutcome =
  | {
      readonly ok: true;
      readonly placeable: true;
      readonly startsAt: string;
      readonly endsAt: string;
    }
  | {
      readonly ok: true;
      readonly placeable: false;
      readonly refusal: PlacementRefusal;
      readonly conflictId?: string;
    }
  | SchedulingFailure;
