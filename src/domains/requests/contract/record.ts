import { z } from "zod";

import type { RequestLocation } from "@/domains/practice/request-locations";

import type { RequestTime } from "./intake";
import type { ClosureReason, HistoryEntry, RequestState } from "./workflow";

/**
 * One request, whole, for a read-only surface. Durable values only: ISO
 * timestamps and enum codes; the UI formats them. Actor emails inside
 * `history` resolve to display names through `actorNames`.
 */
export interface FullRecord {
  id: string;
  /** The version of this read. Opaque: a command hands it back as it is. */
  version: string;
  /** Durable state; the UI maps it with `presentationStatus`. */
  state: RequestState;

  // Contact
  name: string;
  phone: string;
  email: string | null;

  // Preferences
  location: RequestLocation;
  preferredTime: RequestTime;

  // The patient's own words, as submitted
  message: string | null;

  // Receipt: when, in which form language, from which page.
  // Origin (website or staff) is the `created` entry in `history`.
  createdAt: string;
  locale: string;
  sourcePath: string;

  // Where it stands: facts, no actions.
  /** When to call again, while `contacted`. */
  callAgainAt: string | null;
  /** When staff said the patient was booked, while `booked`. */
  bookingConfirmedAt: string | null;
  /** When the appointment is, while `booked`. Null means the time is unknown, never "no
      appointment": a booking from before the portal owned the calendar has none. */
  appointmentAt: string | null;
  /** Closure facts while `closed`, both null for a legacy closure still to be reviewed. */
  closedAt: string | null;
  closureReason: ClosureReason | null;
  legacyReviewRequired: boolean;

  /**
   * Everything recorded about the request, newest first. Staff notes stay inside as
   * `kind: "note"` entries; the UI decides whether to split them out.
   */
  history: readonly HistoryEntry[];

  /**
   * Staff email (trimmed, lowercased) to display name, for the actors that
   * appear in `history` and no one else. An actor absent here renders as
   * the email, the same rule `displayNameOrEmail` applies elsewhere.
   */
  actorNames: Readonly<Record<string, string>>;
}

export const requestIdSchema = z.uuid();
