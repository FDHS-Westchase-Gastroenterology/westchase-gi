import "server-only";

import { executePatientCommand } from "@/domains/patients/server/commands";
import { readRequest } from "@/domains/requests/server/commands";
import { readRequesters } from "@/domains/requests/server/request-intake";
import type { Requester } from "@/domains/requests/server/request-intake";
import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";
import { isMailbox } from "@/platform/text/mailbox";
import { digitsOf } from "@/platform/text/search-key";

/* The patient a request is booked for (issue #356). Booking needs a
   patient linked to the request it came from; a person known only by
   their request becomes one as staff book them. The request already linked
   keeps its patient. Otherwise the requester is registered from the
   request itself (its name, its phone when the number has ten digits, its
   email when it is a mailbox) and linked to it in the same patient command.
   Nothing about the person comes from the caller. When another desk linked
   the request first, that link wins and is the answer.

   The registration goes under the booking's own key and only while the
   request is as the staff member saw it. Sent again, it finds the same
   registration; linking moves no version, so the booking that follows is
   still checked against what they reviewed. */

export type RequestPatientOutcome =
  | { readonly ok: false; readonly code: SchedulingFailureCode }
  | { readonly ok: true; readonly patientId: string };

/** The phone a patient record accepts: ten digits or more, else none. */
function patientPhone(phone: string): string | null {
  const trimmed = phone.trim();
  return digitsOf(trimmed).length >= 10 ? trimmed : null;
}

function patientEmail(email: string | null): string | null {
  const trimmed = email?.trim() ?? "";
  return isMailbox(trimmed) ? trimmed : null;
}

/** Whom a request is for: its patient, or the requester while it has none. */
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

export async function patientForRequest(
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
