import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { dateSchema } from "@/platform/contract";
import type { Person } from "@/platform/contract";
import type { PRACTICE_TIME_ZONE } from "@/platform/time/time";

import type {
  AppointmentStatus,
  Named,
  ReadAt,
  SchedulingFailure,
  SchedulingReadOutcome,
  schedulingRequestSchema,
  VisitTiming,
} from "./commands";

type SchedulingRequest = z.output<typeof schedulingRequestSchema>;

export interface Appointment extends VisitTiming {
  readonly id: string;
  readonly patientId: string;
  readonly providerId: string;
  readonly locationId: string;
  readonly appointmentTypeId: string;
  readonly sourceRequestId: string | null;
  readonly requestWorkflowManaged: boolean;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly reservedFrom: string;
  readonly reservedUntil: string;
  readonly status: AppointmentStatus;
  readonly reason: string | null;
  readonly version: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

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
type VisitCommand = (typeof VISIT_COMMANDS)[number];

interface AppointmentChange {
  readonly id: string;
  readonly version: string;
  readonly command: VisitCommand;
  readonly before: Appointment | null;
  readonly after: Appointment;
  readonly compensatesChangeId: string | null;
  readonly actor: Person;
  readonly occurredAt: string;
  readonly requestChange: {
    readonly requestId: string;
    readonly before: Omit<SchedulingRequest, "id" | "version">;
    readonly afterVersion: string;
    readonly transitionId: string;
  } | null;
}

export type AppointmentReadOutcome = SchedulingReadOutcome<{
  readonly observedAt: string;
  readonly appointment: Appointment & {
    readonly patientName: string;
    readonly patientPhone: string | null;
    readonly providerName: string;
    readonly locationName: string;
    readonly appointmentTypeName: string;
  };
  readonly request: SchedulingRequest | null;
  readonly history: { readonly items: readonly AppointmentChange[]; readonly total: number };
  readonly undo: { readonly changeId: string; readonly expiresAt: string } | null;
}>;

export const appointmentAvailabilityInputSchema = z
  .strictObject({
    providerId: z.uuid(),
    locationId: z.uuid(),
    date: dateSchema,
    appointmentTypeId: z.uuid().nullable(),
    appointmentId: z.uuid().nullable(),
  })
  .refine((input) => input.appointmentTypeId !== null || input.appointmentId !== null);

export type AppointmentAvailabilityOutcome = SchedulingReadOutcome<
  VisitTiming & {
    readonly observedAt: string;
    readonly date: string;
    readonly timeZone: typeof PRACTICE_TIME_ZONE;
    readonly appointmentTypeId: string;
    readonly expectedTypeVersion: string;
    readonly preservesBookedDuration: boolean;
    readonly patientChecked: boolean;
    readonly slots: readonly {
      readonly startsAt: string;
      readonly endsAt: string;
      readonly time: string;
    }[];
  }
>;

export const monthSchema = z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/);

interface AppointmentTypeSummary extends VisitTiming {
  readonly id: string;
  readonly name: string;
  readonly version: string;
}

interface MonthSummaryProvider {
  readonly id: string;
  readonly name: string;
  readonly locations: readonly string[];
  readonly open: number;
  readonly firstOpen: readonly string[];
}

export type MonthSummaryDay =
  | {
      readonly date: string;
      readonly status: "closed";
      readonly open: null;
      readonly bookedShare: null;
      readonly seen: null;
    }
  | {
      readonly date: string;
      readonly status: "past";
      readonly open: null;
      readonly bookedShare: null;
      readonly seen: number;
    }
  | {
      readonly date: string;
      readonly status: "open" | "full";
      readonly open: number;
      readonly bookedShare: number;
      readonly seen: null;
      readonly booked: number;
      readonly capacity: number;
      readonly providers: readonly MonthSummaryProvider[];
    };

export interface MonthSummary extends ReadAt {
  readonly ok: true;
  readonly month: string;
  readonly referenceType: AppointmentTypeSummary;
  readonly days: readonly MonthSummaryDay[];
}
export type MonthSummaryOutcome = MonthSummary | SchedulingFailure;

export const monthAvailabilityInputSchema = z.strictObject({
  month: monthSchema,
  appointmentTypeId: z.uuid(),
  location: z.enum(REQUEST_LOCATIONS),
  patientId: z.uuid().nullable(),
});

export type MonthAvailabilityReason = "booked_out" | "no_hours" | "time_off";

interface MonthAvailabilityEntry {
  readonly providerId: string;
  readonly providerName: string;
  readonly locationId: string | null;
  readonly locationName: string | null;
  readonly open: readonly { readonly startsAt: string; readonly time: string }[];
  readonly booked: number;
  readonly capacity: number;
  readonly reason: MonthAvailabilityReason | null;
}

export interface MonthAvailabilityDay {
  readonly date: string;
  readonly past: boolean;
  readonly open: number;
  readonly booked: number;
  readonly capacity: number;
  readonly providers: readonly MonthAvailabilityEntry[];
}

export interface MonthAvailability extends ReadAt {
  readonly ok: true;
  readonly month: string;
  readonly appointmentType: AppointmentTypeSummary;
  readonly locations: readonly {
    readonly id: string;
    readonly name: string;
    readonly requestLocation: "tampa" | "lutz";
  }[];
  readonly providers: readonly {
    readonly id: string;
    readonly name: string;
    readonly locations: readonly Named[];
  }[];
  readonly days: readonly MonthAvailabilityDay[];
}
export type MonthAvailabilityOutcome = MonthAvailability | SchedulingFailure;
