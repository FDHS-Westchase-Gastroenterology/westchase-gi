import { z } from "zod";

import { appointmentStatusSchema } from "@/domains/scheduling/contract/commands";
import { VISIT_COMMANDS } from "@/domains/scheduling/contract/read-contracts";
import { MedplumFailure } from "@/platform/medplum/failure";
import { idFrom, isoOf, refTo } from "@/platform/medplum/fhir";
import type { Appointment, Stored } from "@/platform/medplum/fhir";
import {
  code,
  fields,
  flag,
  group,
  instant,
  integer,
  native,
  orNull,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
import { author } from "@/platform/session/member";

import { serviceIn, serviceType } from "./scheduling-parameters";

/* A visit as an `Appointment`. Every version says which command made it, so the server's own
   history is the visit's history and Undo can find the exact state before. */

/** A visit, with the timing it was booked under. */
const visitFields = fields({
  patientId: native(z.string()),
  providerId: native(z.string()),
  officeId: native(z.string()),
  typeId: native(z.string()),
  status: native(appointmentStatusSchema),
  startsAt: native(z.iso.datetime()),
  endsAt: native(z.iso.datetime()),
  createdAt: native(z.iso.datetime()),
  durationMinutes: native(z.int().positive()),
  bufferBeforeMinutes: integer("buffer-before", z.int().nonnegative()),
  bufferAfterMinutes: integer("buffer-after", z.int().nonnegative()),
  /** Why it was moved or cancelled. */
  reason: orNull(text("visit-reason", z.string())),
  /** The request it was booked from. */
  requestId: native(z.string().nullable()),
  /** Whether that request moves with it. Visits from before that rule leave theirs alone. */
  requestManaged: flag("request-managed"),
  version: version("record-version"),
  /** The command that left it as it is. */
  change: group(
    "record-change",
    fields({
      /** The name its receipt goes by. */
      id: text("id", z.uuid()),
      command: code("command", z.enum(VISIT_COMMANDS)),
      at: instant("at"),
      by: author("by"),
      /** The change this one undid. */
      undoes: orNull(text("undoes", z.string())),
      /** The version it gave the request it was booked from. */
      requestVersion: orNull(integer("request-version", z.int())),
    }),
  ),
});
export type VisitRecord = RecordOf<typeof visitFields>;
export type VisitStatus = VisitRecord["status"];

export interface Visit extends VisitRecord {
  readonly id: string;
  readonly slotIds: readonly string[];
  readonly resource: Stored<Appointment>;
}

const STATUSES = {
  scheduled: "booked",
  checked_in: "arrived",
  completed: "fulfilled",
  no_show: "noshow",
  cancelled: "cancelled",
} as const satisfies Record<VisitStatus, Appointment["status"]>;

/** Finds the visits that hold time, whatever became of them. */
export const HELD_STATUSES = Object.entries(STATUSES)
  .filter(([status]) => status !== "cancelled")
  .map(([, status]) => status)
  .join(",");

/** The search value for these statuses. */
export const inStatuses = (statuses: readonly VisitStatus[]) =>
  statuses.map((status) => STATUSES[status]).join(",");

export function toAppointment(
  visit: VisitRecord,
  { serviceId, slotIds }: { readonly serviceId: string; readonly slotIds: readonly string[] },
  current?: Appointment,
): Appointment {
  const { requestId, reason } = visit;
  const {
    slot: _slot,
    cancelationReason: _reason,
    supportingInformation: _request,
    ...kept
  } = current ?? {};
  const isCancelled = visit.status === "cancelled";
  return {
    ...kept,
    resourceType: "Appointment",
    status: STATUSES[visit.status],
    ...(isCancelled && reason !== null ? { cancelationReason: { text: reason } } : {}),
    serviceType: [serviceType({ typeId: visit.typeId, officeId: visit.officeId, serviceId })],
    ...(requestId === null ? {} : { supportingInformation: [refTo("Task", requestId)] }),
    start: visit.startsAt,
    end: visit.endsAt,
    minutesDuration: visit.durationMinutes,
    ...(slotIds.length === 0 ? {} : { slot: slotIds.map((id) => refTo("Slot", id)) }),
    created: visit.createdAt,
    participant: [
      { actor: refTo("Patient", visit.patientId), status: "accepted" },
      { actor: refTo("Practitioner", visit.providerId), status: "accepted" },
      { actor: refTo("Location", visit.officeId), status: "accepted" },
    ],
    // A cancelled visit gives its reason in FHIR's own element.
    extension: visitFields.write({ ...visit, reason: isCancelled ? null : reason }, current),
  };
}

/** A visit's record once the request it was booked from is no longer its patient's. */
export function withoutRequest({ resource }: Visit): Appointment {
  const { supportingInformation: _request, ...rest } = resource;
  return rest;
}

/** The visit an `Appointment` holds. One that does not read is an incident, never a free hour. */
export function fromAppointment(resource: Stored<Appointment>): Visit {
  const actor = (type: "Location" | "Patient" | "Practitioner") =>
    resource.participant.map((one) => idFrom(one.actor, type)).find((id) => id !== null);
  const service = resource.serviceType?.map((concept) => serviceIn(concept)).at(0) ?? null;
  const found = visitFields.read(resource);
  const visit = whole(visitFields.schema, {
    ...found,
    patientId: actor("Patient"),
    providerId: actor("Practitioner"),
    officeId: actor("Location"),
    typeId: service?.typeId,
    status: Object.entries(STATUSES).find(([, status]) => status === resource.status)?.[0],
    startsAt: isoOf(resource.start),
    endsAt: isoOf(resource.end),
    createdAt: isoOf(resource.created),
    durationMinutes: resource.minutesDuration,
    reason: resource.cancelationReason?.text ?? found.reason,
    requestId:
      resource.supportingInformation?.map((one) => idFrom(one, "Task")).find((id) => id !== null) ??
      null,
  });
  if (service?.officeId !== visit.officeId) throw new MedplumFailure("integrity");
  const slotIds = (resource.slot ?? []).map((slot) => idFrom(slot, "Slot"));
  return {
    ...visit,
    id: resource.id,
    slotIds: slotIds.filter((id) => id !== null),
    resource,
  };
}
