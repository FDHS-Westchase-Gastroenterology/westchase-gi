import type { z } from "zod";

import type {
  AppointmentTypeIcon,
  appointmentStatusSchema,
} from "@/domains/scheduling/contract/commands";
import type { VISIT_COMMANDS } from "@/domains/scheduling/contract/read-contracts";
import type { TimeOffReason } from "@/domains/scheduling/contract/settings-contracts";
import type { Author } from "@/platform/session/member";
import type { Span } from "@/platform/time/intervals";

/* The practice's calendar as the rules see it. Instants inside a `Span` are epoch milliseconds,
   dates are the practice's own, and minutes count from its midnight. */

export interface Timing {
  readonly durationMinutes: number;
  readonly bufferBeforeMinutes: number;
  readonly bufferAfterMinutes: number;
}

export interface OfficeDay {
  readonly weekday: number;
  readonly openMinute: number;
  readonly closeMinute: number;
}

export interface OfficeRecord {
  readonly name: string;
  readonly active: boolean;
  readonly street: string | null;
  readonly city: string | null;
  readonly region: string | null;
  readonly postal: string | null;
  readonly mapsQuery: string | null;
  /** The office a request form means by this name. */
  readonly requestLocation: "lutz" | "tampa" | null;
  readonly version: number;
  readonly detailsVersion: number;
  /** One window at most for each weekday; none at all means the office sets no limit. */
  readonly hours: readonly OfficeDay[];
}

export interface VisitTypeRecord extends Timing {
  readonly name: string;
  readonly description: string | null;
  readonly icon: AppointmentTypeIcon;
  /** Its place in the booking order. */
  readonly position: number;
  readonly active: boolean;
  /** A deleted type keeps its name for the changes that mention it. */
  readonly archived: boolean;
  readonly version: number;
  readonly createdAt: string;
}

export interface HoursRow extends OfficeDay {
  readonly id: string;
  readonly officeId: string;
  readonly validFrom: string;
  readonly validTo: string | null;
  /** Takes the office's own hours for the day, whatever they become. */
  readonly followsOffice: boolean;
}

export interface ProviderRecord {
  readonly name: string;
  readonly credentials: string | null;
  /** A retired provider keeps their hours and types for a return. */
  readonly active: boolean;
  readonly bookable: boolean;
  readonly position: number;
  readonly createdAt: string;
  /** Moves on with every change; the others with changes to their own part. */
  readonly version: number;
  readonly profileVersion: number;
  readonly hoursVersion: number;
  readonly typesVersion: number;
  /** Every weekly window the provider has or had. */
  readonly hours: readonly HoursRow[];
  readonly typeIds: readonly string[];
}

/** One-off time beside the weekly hours: extra, taken out of them, or time off with a reason. */
export interface Exception extends Span {
  readonly id: string;
  readonly kind: "available" | "unavailable";
  /** Null for both offices. */
  readonly officeId: string | null;
  readonly reason: TimeOffReason | null;
}

/** What decides when a provider can be booked. */
export interface Hours {
  readonly rows: readonly HoursRow[];
  readonly exceptions: readonly Exception[];
}

export interface Closure {
  readonly id: string;
  readonly officeId: string;
  readonly date: string;
  readonly note: string | null;
}

export type VisitStatus = z.output<typeof appointmentStatusSchema>;

/** The command that left a visit as it is. */
export interface VisitChange {
  /** The name its receipt goes by. */
  readonly id: string;
  readonly command: (typeof VISIT_COMMANDS)[number];
  readonly at: string;
  readonly by: Author;
  /** The change this one undid. */
  readonly undoes: string | null;
  /** The version it gave the request it was booked from. */
  readonly requestVersion: number | null;
}

/** A visit, with the timing it was booked under. */
export interface VisitRecord extends Timing {
  readonly patientId: string;
  readonly providerId: string;
  readonly officeId: string;
  readonly typeId: string;
  readonly status: VisitStatus;
  readonly startsAt: string;
  readonly endsAt: string;
  /** Why it was moved or cancelled. */
  readonly reason: string | null;
  /** The request it was booked from. */
  readonly requestId: string | null;
  /** Whether that request moves with it. Visits from before that rule leave theirs alone. */
  readonly requestManaged: boolean;
  readonly version: number;
  readonly createdAt: string;
  readonly change: VisitChange;
}
