import type {
  AppointmentCommandInput,
  AppointmentStatus,
  Named,
  ScheduleReferenceType,
} from "./commands";
import type { AppointmentReadOutcome } from "./read-contracts";

/* The week view's two click cards (issue #345; Figma section 08, H3 and
   H4): the appointment card, which reads one appointment and offers the
   commands its status allows, and the open-time card, which books a
   patient into one open start. Pure and client-safe; the server actions in
   ../actions.ts carry these shapes, and the scheduling service re-checks
   every command against the database's own clock. */

type AppointmentCommand = AppointmentCommandInput["command"];

/** What the appointment card can send: every command but booking and undo. */
export type WeekAppointmentCommand = Exclude<AppointmentCommand, { kind: "book" | "undo" }>;

/** A booking from an open time. It never comes from a request, so the
   server action fills those two in as null. */
export type WeekBookCommand = Omit<
  Extract<AppointmentCommand, { kind: "book" }>,
  "kind" | "requestVersion" | "sourceRequestId"
>;

export type WeekAppointmentStatus = AppointmentStatus;

type ReadAppointment = Extract<AppointmentReadOutcome, { ok: true }>["appointment"];

export type WeekAppointmentDetail = Pick<
  ReadAppointment,
  | "appointmentTypeId"
  | "appointmentTypeName"
  | "endsAt"
  | "id"
  | "locationId"
  | "locationName"
  | "patientId"
  | "patientName"
  | "patientPhone"
  | "providerId"
  | "providerName"
  | "sourceRequestId"
  | "startsAt"
  | "status"
  | "version"
> & {
  readonly observedAt: string;
  /** Set while the request workflow manages the appointment: a reschedule
     or cancel then moves the request with it. */
  readonly requestVersion: string | null;
};

export interface WeekPatient extends Named {
  readonly dateOfBirth: string | null;
}

/** A visit type the open-time card can book at a provider's open time. */
export type OpenTimeType = ScheduleReferenceType;

export interface WeekRescheduleTimes {
  readonly date: string;
  readonly slots: readonly { readonly startsAt: string; readonly time: string }[];
}
