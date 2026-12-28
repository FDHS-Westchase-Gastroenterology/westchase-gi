import type { z } from "zod";

import type {
  appointmentCommandInputSchema,
  schedulingFailureSchema,
} from "@/domains/scheduling/contract/commands";
import { resolveAppointmentStart } from "@/platform/time/time";

/* What staff can do to a visit, with every day and time they named resolved to an instant. */

export type VisitIntent = z.output<typeof appointmentCommandInputSchema>["command"];
type IntentOf<Kind extends VisitIntent["kind"]> = Extract<VisitIntent, { kind: Kind }>;

type Starting<Intent> = Omit<Intent, "start"> & { readonly startsAt: string };
export type Booking = Starting<IntentOf<"book">>;
export type Move = Starting<IntentOf<"reschedule">>;
export type Cancellation = Omit<IntentOf<"cancel">, "callAgainOn"> & {
  readonly callAgainAt: string | null;
};
export type VisitCommand =
  | Booking
  | Cancellation
  | IntentOf<"check_in" | "complete" | "no_show">
  | IntentOf<"undo">
  | Move;

/** A command with its times resolved; null when the practice's clock never shows one, or twice. */
export function resolved(intent: VisitIntent): VisitCommand | null {
  switch (intent.kind) {
    case "book":
    case "reschedule": {
      const { start, ...fields } = intent;
      const startsAt = resolveAppointmentStart(start);
      return startsAt === null ? null : { ...fields, startsAt };
    }
    case "cancel": {
      const { callAgainOn, ...fields } = intent;
      if (callAgainOn === null) return { ...fields, callAgainAt: null };
      const callAgainAt = resolveAppointmentStart({ date: callAgainOn, time: "08:00" });
      return callAgainAt === null ? null : { ...fields, callAgainAt };
    }
    case "check_in":
    case "complete":
    case "no_show":
    case "undo":
      return intent;
    default:
      return intent satisfies never;
  }
}

type Failure = z.output<typeof schedulingFailureSchema>;
export interface Refusal {
  readonly refuse: Failure;
}

export const refuse = (code: Failure["code"]): Refusal => ({ refuse: { ok: false, code } });

/** Refuses for a record that has moved on, and says to which version. */
export const outdated = (
  code: "request_stale_version" | "stale_version" | "type_changed",
  version: number,
): Refusal => ({ refuse: { ok: false, code, currentVersion: String(version) } });
