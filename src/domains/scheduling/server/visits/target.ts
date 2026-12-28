import type { z } from "zod";

import type {
  appointmentCommandInputSchema,
  SchedulingFailure,
} from "@/domains/scheduling/contract/commands";
import type { Visit, VisitRecord } from "@/domains/scheduling/server/records/visit-record";
import { refuse } from "@/platform/medplum/command";
import { MINUTE_MS } from "@/platform/time/practice-clock";
import { resolveAppointmentStart } from "@/platform/time/time";
import { practiceDate } from "@/platform/time/week-calendar";

/* Visit commands with resolved instants, and where each command leaves a visit. */

export type VisitIntent = z.output<typeof appointmentCommandInputSchema>["command"];
type IntentOf<Kind extends VisitIntent["kind"]> = Extract<VisitIntent, { kind: Kind }>;
type Starting<Intent> = Omit<Intent, "start"> & { readonly startsAt: string };
export type Booking = Starting<IntentOf<"book">>;
export type VisitCommand =
  | Booking
  | (Omit<IntentOf<"cancel">, "callAgainOn"> & { readonly callAgainAt: string | null })
  | IntentOf<"check_in" | "complete" | "no_show" | "undo">
  | Starting<IntentOf<"reschedule">>;

export interface Refusal {
  readonly refuse: SchedulingFailure;
}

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

const UNDO_MS = 15 * MINUTE_MS;

/** Until when the last change can be taken back; null when it cannot. An undo is final. */
export function undoUntil({ change }: Pick<Visit, "change">, now: number): number | null {
  const until = Date.parse(change.at) + UNDO_MS;
  return change.command === "undo" || now > until ? null : until;
}

export type Target = Omit<VisitRecord, "change" | "endsAt" | "version">;

const targetOf = ({
  id: _id,
  resource: _resource,
  slotIds: _slotIds,
  change: _change,
  endsAt: _endsAt,
  version: _version,
  ...rest
}: Visit): Target => rest;

const UNTIMED = { durationMinutes: 0, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 };

export function booked(command: Booking, now: Date): Refusal | Target {
  if (Date.parse(command.startsAt) <= now.getTime()) return refuse("appointment_in_past");
  return {
    ...UNTIMED,
    patientId: command.patientId,
    providerId: command.providerId,
    officeId: command.locationId,
    typeId: command.appointmentTypeId,
    status: "scheduled",
    startsAt: command.startsAt,
    reason: null,
    requestId: command.sourceRequestId,
    requestManaged: command.sourceRequestId !== null,
    createdAt: now.toISOString(),
  };
}

function restored(visit: Visit, before: Visit | null, now: Date): Refusal | Target {
  if (undoUntil(visit, now.getTime()) === null) return refuse("undo_unavailable");
  if (before === null) {
    return { ...targetOf(visit), status: "cancelled", reason: "Booking undone" };
  }
  return { ...targetOf(before), requestId: visit.requestId };
}

export function changed(
  visit: Visit,
  command: Exclude<VisitCommand, Booking>,
  { before, now }: { readonly before: Visit | null; readonly now: Date },
): Refusal | Target {
  const current = targetOf(visit);
  const startsAt = Date.parse(visit.startsAt);
  switch (command.kind) {
    case "reschedule":
      if (visit.status !== "scheduled") return refuse("illegal_transition");
      if (Date.parse(command.startsAt) <= now.getTime()) return refuse("appointment_in_past");
      return {
        ...current,
        providerId: command.providerId,
        officeId: command.locationId,
        typeId: command.appointmentTypeId ?? visit.typeId,
        startsAt: command.startsAt,
        reason: command.reason,
      };
    case "cancel":
      return visit.status === "scheduled" || visit.status === "checked_in"
        ? { ...current, status: "cancelled", reason: command.reason }
        : refuse("illegal_transition");
    case "check_in":
      return visit.status === "scheduled" && practiceDate(new Date(startsAt)) === practiceDate(now)
        ? { ...current, status: "checked_in", reason: null }
        : refuse("illegal_transition");
    case "complete":
      return visit.status === "checked_in"
        ? { ...current, status: "completed", reason: null }
        : refuse("illegal_transition");
    case "no_show":
      return visit.status === "scheduled" && startsAt <= now.getTime()
        ? { ...current, status: "no_show", reason: null }
        : refuse("illegal_transition");
    case "undo":
      return restored(visit, before, now);
    default:
      return command satisfies never;
  }
}
