import "server-only";

import { fromPatient } from "@/domains/patients/server/patient-record";
import { readRequest } from "@/domains/requests/server/commands";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import type {
  Appointment,
  AppointmentReadOutcome,
} from "@/domains/scheduling/contract/read-contracts";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { known, readPractice } from "@/domains/scheduling/server/practice";
import { fromAppointment } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { authorEmail, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { failed } from "@/platform/medplum/command";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { isoAt } from "@/platform/time/practice-clock";

import { requestAnswer } from "./coordination";
import { undoUntil } from "./target";

/** One visit as it is now, or null when there is none with this id. */
export async function readVisit(reader: FhirReader, id: string): Promise<Visit | null> {
  const appointment = await reader.read("Appointment", id);
  return appointment === null ? null : fromAppointment(appointment);
}

/** What each command on a visit left, newest first (first record of each version is the change). */
export async function readVisitChanges(reader: FhirReader, id: string): Promise<readonly Visit[]> {
  const records = await reader.history("Appointment", id);
  const changes = new Map<number, Visit>();
  for (const record of records) {
    const visit = fromAppointment(record);
    changes.set(visit.version, visit);
  }
  return [...changes.values()].toSorted((a, b) => b.version - a.version);
}

/* One visit as its card shows it: what it is, what was done to it, and whether the last of that
   can still be taken back. */

type Answer = Extract<AppointmentReadOutcome, { ok: true }>;
type Change = Answer["history"]["items"][number];

/** The newest changes a card reads. A visit with more is rare, and the total says so. */
const HISTORY_LENGTH = 50;

function snapshot(visit: Visit): Appointment {
  const { from, until } = heldBy(visit);
  return {
    id: visit.id,
    patientId: visit.patientId,
    providerId: visit.providerId,
    locationId: visit.officeId,
    appointmentTypeId: visit.typeId,
    sourceRequestId: visit.requestId,
    requestWorkflowManaged: visit.requestManaged,
    startsAt: visit.startsAt,
    endsAt: visit.endsAt,
    durationMinutes: visit.durationMinutes,
    bufferBeforeMinutes: visit.bufferBeforeMinutes,
    bufferAfterMinutes: visit.bufferAfterMinutes,
    reservedFrom: isoAt(from),
    reservedUntil: isoAt(until),
    status: visit.status,
    reason: visit.reason,
    version: String(visit.version),
    createdAt: visit.createdAt,
    updatedAt: visit.change.at,
  };
}

/** What a change to the visit did to its request, read from the request's own decisions. */
function requestChangeOf(
  { change: { requestVersion } }: Visit,
  request: StoredRequest | null,
): Change["requestChange"] {
  const decision = request?.decisions.find(({ version }) => version === requestVersion);
  if (request === null || requestVersion === null || decision === undefined) return null;
  const { state, callAgainAt, appointmentAt } = decision.prior;
  return {
    requestId: request.id,
    before: { state, callAgainAt, appointmentAt },
    afterVersion: String(requestVersion),
    transitionId: decision.id,
  };
}

function toChange(
  visit: Visit,
  before: Visit | undefined,
  { request, staff }: { readonly request: StoredRequest | null; readonly staff: StaffDirectory },
): Change {
  const { command, at, by, undoes } = visit.change;
  return {
    id: visit.change.id,
    version: String(visit.version),
    command,
    before: before === undefined ? null : snapshot(before),
    after: snapshot(visit),
    compensatesChangeId: undoes,
    actor: { id: "id" in by ? by.id : null, email: authorEmail(staff, by) },
    occurredAt: at,
    requestChange: requestChangeOf(visit, request),
  };
}

/** How the last change can be taken back, while the request has not moved on without the visit. */
function undoFor(visit: Visit, request: StoredRequest | null, now: number): Answer["undo"] {
  const until = undoUntil(visit, now);
  const { requestVersion } = visit.change;
  const isCurrent =
    !visit.requestManaged ||
    request === null ||
    requestVersion === null ||
    request.version === requestVersion;
  return until === null || !isCurrent
    ? null
    : { changeId: visit.change.id, expiresAt: isoAt(until) };
}

async function assemble(reader: FhirReader, id: string): Promise<AppointmentReadOutcome> {
  const now = new Date();
  const visit = await readVisit(reader, id);
  if (visit === null) return failed("not_found");
  const [practice, stored, request, changes, staff] = await Promise.all([
    readPractice(reader),
    reader.read("Patient", visit.patientId),
    visit.requestId === null ? null : readRequest(reader, visit.requestId),
    readVisitChanges(reader, id),
    readStaffDirectory(reader),
  ]);
  if (stored === null || changes.at(0)?.version !== visit.version) {
    throw new MedplumFailure("integrity");
  }
  const patient = fromPatient(stored);
  const managed = visit.requestManaged ? request : null;
  const items = changes
    .slice(0, HISTORY_LENGTH)
    .map((change, index) => toChange(change, changes.at(index + 1), { request, staff }));
  return {
    ok: true,
    observedAt: now.toISOString(),
    appointment: {
      ...snapshot(visit),
      patientName: patient.name,
      patientPhone: patient.phone,
      providerName: known(practice.providers, visit.providerId).name,
      locationName: known(practice.offices, visit.officeId).name,
      appointmentTypeName: known(practice.types, visit.typeId).name,
    },
    request: managed === null ? null : requestAnswer(managed.id, managed),
    history: { items, total: changes.length },
    undo: undoFor(visit, managed, now.getTime()),
  };
}

/** Reads one visit with its history. */
export async function readAppointment(
  actor: Pick<Actor, "id">,
  appointmentId: string,
  reader?: FhirReader,
): Promise<AppointmentReadOutcome> {
  return answerRead<AppointmentReadOutcome>(actor, {
    action: "appointment.read",
    reader,
    assemble: async (fhir) => assemble(fhir, appointmentId),
    shows: () => ({ about: `Appointment/${appointmentId}` }),
  });
}
