import type { z } from "zod";

import type { AppointmentCommandInput, appointmentStatusSchema } from "./commands";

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

export type WeekAppointmentStatus = z.output<typeof appointmentStatusSchema>;

export interface WeekAppointmentDetail {
  readonly observedAt: string;
  readonly id: string;
  readonly version: number;
  readonly patientId: string;
  readonly providerId: string;
  readonly locationId: string;
  readonly appointmentTypeId: string;
  /** The request it was booked from; the full-record sheet opens on it. */
  readonly sourceRequestId: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: WeekAppointmentStatus;
  readonly patientName: string;
  readonly providerName: string;
  readonly locationName: string;
  readonly appointmentTypeName: string;
  readonly patientPhone: string | null;
  /** Set while the request workflow manages the appointment: a reschedule
     or cancel then moves the request with it. */
  readonly requestVersion: number | null;
}

export interface WeekPatient {
  readonly id: string;
  readonly name: string;
  readonly dateOfBirth: string | null;
}

/** A visit type the open-time card can book at a provider's open time. */
export interface OpenTimeType {
  readonly id: string;
  readonly name: string;
  readonly durationMinutes: number;
  readonly version: number;
}

export interface WeekRescheduleTimes {
  readonly date: string;
  readonly slots: readonly { readonly startsAt: string; readonly time: string }[];
}
