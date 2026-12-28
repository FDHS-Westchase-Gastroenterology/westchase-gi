import { z } from "zod";

import { appointmentStatusSchema } from "@/domains/scheduling/contract/commands";
import { VISIT_COMMANDS } from "@/domains/scheduling/contract/read-contracts";
import type { VisitRecord, VisitStatus } from "@/domains/scheduling/server/model";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  booleanIn,
  codeOf,
  extBoolean,
  extCode,
  extensionOf,
  extGroup,
  extInstant,
  extInteger,
  extString,
  idFrom,
  instantIn,
  integerIn,
  otherExtensions,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Appointment, Stored } from "@/platform/medplum/fhir";
import { extensionUrl } from "@/platform/medplum/names";
import { authorIn, authorRef } from "@/platform/session/member";

import { serviceIn, serviceType } from "./scheduling-parameters";

/* A visit as an `Appointment`. Every version says which command made it, so the server's own
   history is the visit's history and Undo can find the exact state before. */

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

const OWN = [
  "buffer-before",
  "buffer-after",
  "visit-reason",
  "request-managed",
  "record-version",
  "record-change",
] as const;

export function toAppointment(
  visit: VisitRecord,
  { serviceId, slotIds }: { readonly serviceId: string; readonly slotIds: readonly string[] },
  current?: Appointment,
): Appointment {
  const { change, requestId, reason } = visit;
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
    extension: [
      ...otherExtensions(current, OWN),
      ...extInteger("buffer-before", visit.bufferBeforeMinutes),
      ...extInteger("buffer-after", visit.bufferAfterMinutes),
      ...extString("visit-reason", isCancelled ? null : reason),
      ...extBoolean("request-managed", visit.requestManaged ? true : null),
      ...extInteger("record-version", visit.version),
      extGroup("record-change", [
        ...extString("id", change.id),
        ...extCode("command", change.command),
        ...extInstant("at", change.at),
        { url: extensionUrl("by"), valueReference: authorRef(change.by) },
        ...extString("undoes", change.undoes),
        ...extInteger("request-version", change.requestVersion),
      ]),
    ],
  };
}

const visitSchema = z.object({
  patientId: z.string(),
  providerId: z.string(),
  officeId: z.string(),
  typeId: z.string(),
  status: appointmentStatusSchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  durationMinutes: z.int().positive(),
  bufferBeforeMinutes: z.int().nonnegative(),
  bufferAfterMinutes: z.int().nonnegative(),
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
  change: z.object({
    id: z.uuid(),
    command: z.enum(VISIT_COMMANDS),
    at: z.iso.datetime(),
    by: z.union([z.object({ id: z.string() }), z.object({ email: z.string() })]),
    undoes: z.string().nullable(),
    requestVersion: z.int().nullable(),
  }),
});

const isoOf = (instant: string | undefined) =>
  instant === undefined ? null : new Date(instant).toISOString();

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
  const change = extensionOf(resource, "record-change");
  const parsed = visitSchema.safeParse({
    patientId: actor("Patient"),
    providerId: actor("Practitioner"),
    officeId: actor("Location"),
    typeId: service?.typeId,
    status: Object.entries(STATUSES).find(([, status]) => status === resource.status)?.[0],
    startsAt: isoOf(resource.start),
    endsAt: isoOf(resource.end),
    durationMinutes: resource.minutesDuration,
    bufferBeforeMinutes: integerIn(resource, "buffer-before"),
    bufferAfterMinutes: integerIn(resource, "buffer-after"),
    version: integerIn(resource, "record-version"),
    createdAt: isoOf(resource.created),
    change: {
      id: stringIn(change, "id"),
      command: codeOf(change, "command"),
      at: instantIn(change, "at"),
      by: authorIn(extensionOf(change, "by")?.valueReference),
      undoes: stringIn(change, "undoes"),
      requestVersion: integerIn(change, "request-version"),
    },
  });
  if (!parsed.success || service?.officeId !== parsed.data.officeId) {
    throw new MedplumFailure("integrity");
  }
  const slotIds = (resource.slot ?? []).map((slot) => idFrom(slot, "Slot"));
  return {
    ...parsed.data,
    id: resource.id,
    reason: resource.cancelationReason?.text ?? stringIn(resource, "visit-reason"),
    requestId:
      resource.supportingInformation?.map((one) => idFrom(one, "Task")).find((id) => id !== null) ??
      null,
    requestManaged: booleanIn(resource, "request-managed") === true,
    slotIds: slotIds.filter((id) => id !== null),
    resource,
  };
}
