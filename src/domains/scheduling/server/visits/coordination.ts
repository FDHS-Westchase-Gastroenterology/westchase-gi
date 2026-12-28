import "server-only";

import type { z } from "zod";

import { readRequest } from "@/domains/requests/server/commands";
import { withDecision } from "@/domains/requests/server/request-task";
import type { RequestRecord, StoredRequest } from "@/domains/requests/server/request-task";
import { workAfter } from "@/domains/requests/server/workflow-rules";
import type { RequestChange } from "@/domains/requests/server/workflow-rules";
import type { schedulingRequestSchema } from "@/domains/scheduling/contract/commands";
import { HELD_STATUSES } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import type { FhirReader } from "@/platform/medplum/search";

import { outdated, refuse } from "./visit-command";
import type { Refusal, VisitCommand } from "./visit-command";

/* A visit booked from an appointment request moves the request with it: both change in the same
   transaction or neither does. */

/** The request a command also moves, or null when it moves none. */
export interface Coordination {
  readonly request: StoredRequest | null;
  readonly isMoved: boolean;
}

/** Whether a request can be booked for a patient now. */
async function bookable(
  reader: FhirReader,
  request: StoredRequest | null,
  patientId: string,
): Promise<Refusal | null> {
  if (request?.patientId !== patientId) return refuse("request_link_conflict");
  const { matches } = await reader.all("Appointment", {
    "supporting-info": `Task/${request.id}`,
    status: HELD_STATUSES,
  });
  return matches.length === 0 && request.appointmentId === null
    ? null
    : refuse("request_already_booked");
}

const isOpen = ({ work }: StoredRequest) => work.state === "new" || work.state === "contacted";

/**
 * Reads the request a visit was booked from and checks that the staff member saw it as it is.
 * Arrivals and outcomes say nothing about the request, so they carry no version of it.
 */
export async function coordinate(
  reader: FhirReader,
  command: VisitCommand,
  visit: Visit | null,
): Promise<Coordination | Refusal> {
  const requestId = command.kind === "book" ? command.sourceRequestId : (visit?.requestId ?? null);
  const request = requestId === null ? null : await readRequest(reader, requestId);
  if (command.kind === "book" && requestId !== null) {
    const refusal = await bookable(reader, request, command.patientId);
    if (refusal !== null) return refusal;
  }
  const isManaged = command.kind === "book" || visit?.requestManaged === true;
  const version = "requestVersion" in command ? command.requestVersion : null;
  if (request === null || !isManaged || !("requestVersion" in command)) {
    return version === null ? { request, isMoved: false } : refuse("invalid_command");
  }
  if (version === null) return refuse("request_version_required");
  if (version !== String(request.version))
    return outdated("request_stale_version", request.version);
  const isActionable =
    command.kind === "undo" ||
    (command.kind === "book" ? isOpen(request) : request.work.state === "booked");
  return isActionable ? { request, isMoved: true } : refuse("request_not_actionable");
}

/** The same for Undo, which moves the request only if the change it takes back did. */
export function coordinateUndo(
  { request, isMoved }: Coordination,
  { change }: Visit,
): Coordination | Refusal {
  if (!isMoved || change.requestVersion === null) return { request, isMoved: false };
  return change.requestVersion === request?.version
    ? { request, isMoved }
    : refuse("request_undo_unavailable");
}

/** What a command decides about the request; null when only the time of its visit changes. */
function decisionFor(
  command: VisitCommand,
  request: StoredRequest,
  startsAt: string,
): RequestChange | null {
  if (command.kind === "book")
    return { command: "confirm_booking_handoff", appointmentAt: startsAt };
  if (command.kind === "cancel") {
    return command.requestOutcome === "close"
      ? { command: "close_request", reason: "wont_schedule" }
      : { command: "reopen_request", callAgainAt: command.callAgainAt };
  }
  const latest = request.decisions.at(-1);
  return command.kind === "undo" && latest?.version === request.version
    ? { command: "undo_latest_transition", decisionId: latest.id }
    : null;
}

export interface MovedRequest {
  readonly next: RequestRecord;
  /** The decision it took, or null when only the time of its visit changed. */
  readonly decision: RequestChange["command"] | null;
}

/** A request once a command has moved it, or why it does not take the change. The visit it is
 * booked into is for the caller to set. */
export function requestAfter(
  request: StoredRequest,
  command: VisitCommand,
  {
    startsAt,
    by,
    now,
  }: { readonly startsAt: string; readonly by: { readonly id: string }; readonly now: Date },
): MovedRequest | Refusal {
  const at = now.toISOString();
  const change = decisionFor(command, request, startsAt);
  if (change === null) {
    const work = { ...request.work, appointmentAt: startsAt };
    return {
      next: { ...request, version: request.version + 1, work, activity: { at, by } },
      decision: null,
    };
  }
  if (change.command === "reopen_request") {
    if (change.callAgainAt === null) return refuse("request_follow_up_required");
    if (Date.parse(change.callAgainAt) <= now.getTime()) return refuse("invalid_command");
  }
  const applied = workAfter(request, change, at);
  if ("refuse" in applied) return refuse("request_transition_rejected");
  const undoes = change.command === "undo_latest_transition" ? { undoes: change.decisionId } : {};
  const next = withDecision(request, { ...applied, ...undoes, command: change.command, by, at });
  return { next, decision: change.command };
}

export const requestAnswer = (
  id: string,
  { work, version }: Pick<RequestRecord, "version" | "work">,
): z.output<typeof schedulingRequestSchema> => ({
  id,
  state: work.state,
  version: String(version),
  callAgainAt: work.callAgainAt,
  appointmentAt: work.appointmentAt,
});
