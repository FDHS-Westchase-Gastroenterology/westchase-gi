import "server-only";

import { PRINT_ID_LIMIT } from "@/domains/requests/contract/print-selection";
import { requestIdSchema } from "@/domains/requests/contract/record";
import type { FullRecord } from "@/domains/requests/contract/record";
import { STATUS_STATES } from "@/domains/requests/contract/workflow";
import type { RequestStatus } from "@/domains/requests/contract/workflow";
import type { FhirReader } from "@/platform/medplum/search";
import { staffReader } from "@/platform/session/reader";

import { readFullRecords, readFullRecordsIn } from "./record-reads";

/**
 * A print packet is whole or it is nothing: patient details render only when
 * every page can print (ARCHITECTURE.md "Atomicity").
 * - `unavailable`: a read failed, or a stored record or the order was invalid.
 * - `missing`: a chosen request no longer exists, so the packet cannot be
 *   the list staff chose.
 * `preparedAt` is the one ISO time the whole packet was read at; every page
 * prints it.
 */
type RequestPrintPacketResult =
  | { ok: true; records: FullRecord[]; preparedAt: string }
  | { ok: false; reason: "unavailable" | "missing" };

const oldestFirst = (records: readonly FullRecord[]): FullRecord[] =>
  records.toSorted(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

/** Every request in the chosen statuses, oldest first. */
export async function prepareStatusRequestPrintPacket(
  statuses: readonly RequestStatus[],
  reader?: FhirReader,
): Promise<RequestPrintPacketResult> {
  if (statuses.length === 0) return { ok: false, reason: "unavailable" };
  try {
    const states = [...new Set(statuses)].map((status) => STATUS_STATES[status]);
    const records = await readFullRecordsIn(reader ?? (await staffReader()), states);
    const preparedAt = new Date().toISOString();
    return { ok: true, records: oldestFirst(records), preparedAt };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * Exactly the chosen requests, re-validated here rather than trusted from
 * the URL, oldest first. Every id must still name a request; one that does
 * not fails the whole packet rather than printing part of the list.
 */
export async function prepareIdRequestPrintPacket(
  chosen: readonly string[],
  reader?: FhirReader,
): Promise<RequestPrintPacketResult> {
  const ids = [...new Set(chosen)];
  if (
    ids.length === 0 ||
    ids.length !== chosen.length ||
    ids.length > PRINT_ID_LIMIT ||
    !ids.every((id) => requestIdSchema.safeParse(id).success)
  )
    return { ok: false, reason: "unavailable" };

  try {
    const records = await readFullRecords(reader ?? (await staffReader()), ids);
    const preparedAt = new Date().toISOString();
    if (records.length !== ids.length) return { ok: false, reason: "missing" };
    return { ok: true, records: oldestFirst(records), preparedAt };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
