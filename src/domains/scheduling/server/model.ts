import type { TimeOffReason } from "@/domains/scheduling/contract/settings-contracts";
import type { Span } from "@/platform/time/intervals";

import type { HoursRow } from "./records/provider-record";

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
