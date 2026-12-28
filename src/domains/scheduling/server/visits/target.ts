import type { VisitRecord } from "@/domains/scheduling/server/model";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { refuse } from "@/platform/medplum/command";
import { practiceDate } from "@/platform/time/week-calendar";

import type { Refusal, VisitCommand } from "./visit-command";
import { undoUntil } from "./visit-history";

/* Where a command would leave a visit. Whether the time is free, and what becomes of the request
   the visit was booked from, is decided from this. */

/** A visit after a command, before it is known who made the change and under which version. */
export type Target = Omit<VisitRecord, "change" | "endsAt" | "version">;

const targetOf = (visit: Visit): Target => ({
  patientId: visit.patientId,
  providerId: visit.providerId,
  officeId: visit.officeId,
  typeId: visit.typeId,
  status: visit.status,
  startsAt: visit.startsAt,
  durationMinutes: visit.durationMinutes,
  bufferBeforeMinutes: visit.bufferBeforeMinutes,
  bufferAfterMinutes: visit.bufferAfterMinutes,
  reason: visit.reason,
  requestId: visit.requestId,
  requestManaged: visit.requestManaged,
  createdAt: visit.createdAt,
});

/** Its timing is the visit type's, which is only known once the type is read. */
const UNTIMED = { durationMinutes: 0, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 };

type Existing = Exclude<VisitCommand, { kind: "book" }>;

export function booked(
  command: Extract<VisitCommand, { kind: "book" }>,
  now: Date,
): Refusal | Target {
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

/** The visit as it was before its last change. A booking has no before: undone, it is cancelled. */
function restored(visit: Visit, before: Visit | null, now: Date): Refusal | Target {
  if (undoUntil(visit, now.getTime()) === null) return refuse("undo_unavailable");
  if (before === null) {
    return { ...targetOf(visit), status: "cancelled", reason: "Booking undone" };
  }
  // A request taken off the visit since stays off it.
  return { ...targetOf(before), requestId: visit.requestId };
}

export function changed(
  visit: Visit,
  command: Existing,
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
