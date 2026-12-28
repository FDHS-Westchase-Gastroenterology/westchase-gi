import "server-only";

import type { RequestLocation } from "@/domains/practice/request-locations";
import type { RequestTime } from "@/domains/requests/contract/intake";
import { presentationStatus, STATUS_STATES } from "@/domains/requests/contract/workflow";
import type { RequestStatus } from "@/domains/requests/contract/workflow";
import { authorEmail } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";

import { orderQueueRows } from "./queue-attention";
import type { AttentiveRow } from "./queue-attention";
import { readRequesters } from "./request-intake";
import { fromTask, inStates, isRequest, REQUEST_TASKS } from "./request-task";
import type { StoredRequest } from "./request-task";

/* The rows of Home's list, and the one row Schedule refreshes after a visit's request changed. */

export interface QueueRow {
  readonly id: string;
  readonly name: string;
  readonly phone: string;
  /** Only to be searched by: no list shows it. */
  readonly email: string | null;
  readonly location: RequestLocation;
  readonly preferredTime: RequestTime;
  readonly locale: string;
  readonly status: RequestStatus;
  readonly created_at: string;
  readonly follow_up_at: string | null;
  /** The version a command hands back, so a row can be worked where it is read. */
  readonly version: string;
  /** The linked patient record; the request card books directly when present. */
  readonly patientId: string | null;
}

/** A queue row in its attention bucket that also knows who last worked it. */
export type WorkedQueueRow = AttentiveRow<QueueRow> & { readonly lastActivityBy: string | null };

async function rowsOf(
  reader: FhirReader,
  requests: readonly StoredRequest[],
): Promise<readonly QueueRow[]> {
  const requesters = await readRequesters(reader, requests);
  return requests.map((request) => {
    const requester = requesters.get(request.id);
    if (requester === undefined) throw new MedplumFailure("integrity");
    return {
      id: request.id,
      name: requester.name,
      phone: requester.phone,
      email: requester.email,
      location: request.location,
      preferredTime: request.preferredTime,
      locale: request.locale,
      status: presentationStatus(request.work.state),
      created_at: request.receivedAt,
      follow_up_at: request.work.callAgainAt,
      version: String(request.version),
      patientId: request.patientId,
    };
  });
}

/** The rows in attention order, each with its bucket, its newest activity and who did it. */
async function worked(
  reader: FhirReader,
  requests: readonly StoredRequest[],
  staff: StaffDirectory,
  now: Date,
): Promise<readonly WorkedQueueRow[]> {
  const activity = new Map(
    requests.flatMap(({ id, activity: last }) => (last === null ? [] : [[id, last] as const])),
  );
  const ordered = orderQueueRows(
    // The search order says nothing, so ties inside a bucket fall back to the id.
    (await rowsOf(reader, requests)).toSorted((a, b) => a.id.localeCompare(b.id)),
    new Map([...activity].map(([id, { at }]) => [id, at])),
    now,
  );
  return ordered.map((row) => {
    const by = activity.get(row.id)?.by ?? null;
    return { ...row, lastActivityBy: by === null ? null : authorEmail(staff, by) };
  });
}

/**
 * Every request with one of these statuses, in attention order. Throws when any part cannot be
 * read, so a short list is never shown as the whole day.
 */
export async function readRows(
  reader: FhirReader,
  statuses: readonly RequestStatus[],
  staff: StaffDirectory,
  now: Date,
): Promise<readonly WorkedQueueRow[]> {
  const { matches } = await reader.all("Task", {
    ...REQUEST_TASKS,
    "business-status": inStates(statuses.flatMap((status) => STATUS_STATES[status])),
  });
  return worked(
    reader,
    matches.map((task) => fromTask(task)),
    staff,
    now,
  );
}

/** The newest closed requests, the rest beneath the open ones. */
export async function readClosedRows(
  reader: FhirReader,
  limit: number,
): Promise<readonly QueueRow[]> {
  const { matches } = await reader.some(
    "Task",
    {
      ...REQUEST_TASKS,
      "business-status": inStates(["closed"]),
      _sort: "-authored-on,_id",
    },
    { count: limit },
  );
  return rowsOf(
    reader,
    matches.map((task) => fromTask(task)),
  );
}

/** One request as the list shows it, or null when there is none with this id. */
export async function readWorkedRow(
  reader: FhirReader,
  requestId: string,
  staff: StaffDirectory,
  now: Date,
): Promise<WorkedQueueRow | null> {
  const task = await reader.read("Task", requestId);
  if (task === null || !isRequest(task)) return null;
  return (await worked(reader, [fromTask(task)], staff, now)).at(0) ?? null;
}
