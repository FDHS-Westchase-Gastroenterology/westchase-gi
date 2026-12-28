import "server-only";

import type { CardBookCommand, CardBookOutcome } from "@/domains/booking/contract";
import {
  bookedPatient,
  executeAppointmentCommand,
} from "@/domains/scheduling/server/visits/command";
import { isOutage, logFailure, MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";

import { patientForRequest } from "./register";
import type { RequestPatientOutcome } from "./register";

export interface CardBooking {
  readonly idempotencyKey: string;
  readonly command: CardBookCommand;
}

/** The patient a booking is for, registered from the request when nobody has yet. */
async function patientOf(
  actor: Actor,
  { idempotencyKey, command: { patientId, sourceRequestId, requestVersion } }: CardBooking,
  reader: FhirReader | undefined,
): Promise<RequestPatientOutcome> {
  if (patientId !== null) return { ok: true, patientId };
  if (sourceRequestId === null) return { ok: false, code: "invalid_command" };
  if (requestVersion === null) return { ok: false, code: "request_version_required" };
  // A booking already made under this key names its patient, wherever the request has gone since.
  const booked = await bookedPatient(actor, idempotencyKey);
  if (booked !== null) return { ok: true, patientId: booked };
  return patientForRequest(
    actor,
    { requestId: sourceRequestId, requestVersion, idempotencyKey },
    reader,
  );
}

/**
 * Books a visit from a record card. Registering the requester and booking the visit are two
 * commands: when the booking is refused the patient stays registered and linked, and the request
 * stays unbooked.
 */
export async function bookCard(
  actor: Actor,
  booking: CardBooking,
  reader?: FhirReader,
): Promise<CardBookOutcome> {
  try {
    const patient = await patientOf(actor, booking, reader);
    if (!patient.ok) return patient;
    const outcome = await executeAppointmentCommand(actor, {
      idempotencyKey: booking.idempotencyKey,
      command: { kind: "book", ...booking.command, patientId: patient.patientId },
    });
    return outcome.ok ? { ok: true } : { ok: false, code: outcome.code };
  } catch (error) {
    if (!(error instanceof MedplumFailure) && !isOutage(error)) throw error;
    logFailure("booking", error);
    return { ok: false, code: "unavailable" };
  }
}
