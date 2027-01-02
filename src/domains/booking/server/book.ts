import "server-only";

import type { CardBookCommand, CardBookOutcome } from "@/domains/booking/contract";
import { executePatientCommand } from "@/domains/patients/server/commands";
import { readRequest } from "@/domains/requests/server/commands";
import { readRequesters } from "@/domains/requests/server/request-intake";
import type { Requester } from "@/domains/requests/server/request-intake";
import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";
import {
  bookedPatient,
  executeAppointmentCommand,
} from "@/domains/scheduling/server/visits/command";
import { isOutage, logFailure, MedplumFailure } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";
import { isMailbox } from "@/platform/text/mailbox";
import { digitsOf } from "@/platform/text/search-key";

export interface CardBooking {
  readonly idempotencyKey: string;
  readonly command: CardBookCommand;
}

type RequestPatientOutcome =
  | { readonly ok: false; readonly code: SchedulingFailureCode }
  | { readonly ok: true; readonly patientId: string };

const patientPhone = (phone: string): string | null => {
  const trimmed = phone.trim();
  return digitsOf(trimmed).length >= 10 ? trimmed : null;
};

const patientEmail = (email: string | null): string | null => {
  const trimmed = email?.trim() ?? "";
  return isMailbox(trimmed) ? trimmed : null;
};

async function readRequestPerson(
  reader: FhirReader,
  requestId: string,
): Promise<{ readonly patientId: string } | { readonly requester: Requester } | null> {
  return consistently(reader, async () => {
    const request = await readRequest(reader, requestId);
    if (request === null) return null;
    if (request.patientId !== null) return { patientId: request.patientId };
    const requester = (await readRequesters(reader, [request])).get(request.id);
    return requester === undefined ? null : { requester };
  });
}

const REGISTRATION_REFUSALS: Readonly<Record<string, SchedulingFailureCode>> = {
  stale_version: "request_stale_version",
  request_not_found: "not_found",
  unauthorized: "unauthorized",
  pending: "pending",
};

async function patientForRequest(
  actor: Actor,
  {
    requestId,
    requestVersion,
    idempotencyKey,
  }: {
    readonly requestId: string;
    readonly requestVersion: string;
    readonly idempotencyKey: string;
  },
  reader?: FhirReader,
): Promise<RequestPatientOutcome> {
  const fhir = reader ?? (await staffReader());
  const person = await readRequestPerson(fhir, requestId);
  if (person === null) return { ok: false, code: "not_found" };
  if ("patientId" in person) return { ok: true, patientId: person.patientId };
  const { name, phone, email } = person.requester;
  const created = await executePatientCommand(
    actor,
    {
      idempotencyKey,
      command: {
        kind: "create",
        patient: { name: name.trim(), phone: patientPhone(phone), email: patientEmail(email) },
        requestId,
      },
    },
    { version: requestVersion },
  );
  if (created.ok) return { ok: true, patientId: created.patientId };
  if (created.code === "request_link_conflict") {
    const winner = await readRequestPerson(fhir, requestId);
    return winner !== null && "patientId" in winner
      ? { ok: true, patientId: winner.patientId }
      : { ok: false, code: "unavailable" };
  }
  return { ok: false, code: REGISTRATION_REFUSALS[created.code] ?? "unavailable" };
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
