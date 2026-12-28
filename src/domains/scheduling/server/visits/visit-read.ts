import "server-only";

import type { z } from "zod";

import { fromPatient } from "@/domains/patients/server/patient-record";
import { readRequest } from "@/domains/requests/server/commands";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import type {
  appointmentSchema,
  AppointmentReadOutcome,
} from "@/domains/scheduling/contract/read-contracts";
import { refused } from "@/domains/scheduling/server/calendar/grid-parts";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { readPractice } from "@/domains/scheduling/server/practice";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { authorEmail, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { isoAt } from "@/platform/time/practice-clock";

import { requestAnswer } from "./coordination";
import { readVisit, readVisitChanges, undoUntil } from "./visit-history";

/* One visit as its card shows it: what it is, what was done to it, and whether the last of that
   can still be taken back. */

type Answer = Extract<AppointmentReadOutcome, { ok: true }>;
type Change = Answer["history"]["items"][number];

/** The newest changes a card reads. A visit with more is rare, and the total says so. */
const HISTORY_LENGTH = 50;

function snapshot(visit: Visit): z.output<typeof appointmentSchema> {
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
  if (visit === null) return refused("not_found");
  const [practice, stored, request, changes, staff] = await Promise.all([
    readPractice(reader),
    reader.read("Patient", visit.patientId),
    visit.requestId === null ? null : readRequest(reader, visit.requestId),
    readVisitChanges(reader, id),
    readStaffDirectory(reader),
  ]);
  const provider = practice.providers.find(({ id: one }) => one === visit.providerId);
  const office = practice.offices.find(({ id: one }) => one === visit.officeId);
  const type = practice.types.find(({ id: one }) => one === visit.typeId);
  if (
    stored === null ||
    provider === undefined ||
    office === undefined ||
    type === undefined ||
    changes.at(0)?.version !== visit.version
  ) {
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
      providerName: provider.name,
      locationName: office.name,
      appointmentTypeName: type.name,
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
    shows: (answer) => (answer.ok ? { about: `Appointment/${appointmentId}` } : null),
  });
}
