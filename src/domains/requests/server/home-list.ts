import "server-only";

import { z } from "zod";

import type { HomeLine } from "@/domains/requests/contract/home-line";
import { NO_STAFF, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import { recordAccess } from "@/platform/medplum/access-evidence";
import { logFailure } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";

import { lineFor } from "./home-line-for";
import { readClosedRows, readRows, readWorkedRow } from "./queue";
import type { QueueRow, WorkedQueueRow } from "./queue";

/* Home's list: every open request in attention order, then the newest closed ones. Every
   display string is assembled against the caller's one clock, so SSR and hydration agree. */

/* The closed tail rides along so `status: Closed` is a real slice, windowed
   because home is a working surface, not the archive. */
const CLOSED_WINDOW = 60;
/* Home's filters need all of the open ones. */
const OPEN = ["new", "contacted", "scheduled"] as const;

interface HomeList {
  /** Null when the open requests could not be read: never an empty day. */
  readonly lines: HomeLine[] | null;
  /** True when older closed requests exist past the window. */
  readonly closedCapped: boolean;
}

const closedAsWorked = (row: QueueRow): WorkedQueueRow => ({
  ...row,
  bucket: "closed",
  lastActivityAt: null,
  lastActivityBy: null,
});

/* The reads settle independently: a failed closed read narrows the list rather than blanking
   it, and a failed name read leaves out who last worked a request. */
async function readLines(
  reader: FhirReader,
  linked: string | readonly string[] | undefined,
  now: Date,
) {
  const staff = await readStaffDirectory(reader).catch((error: unknown) => {
    logFailure("staff names", error);
    return NO_STAFF;
  });
  const [open, closed] = await Promise.allSettled([
    readRows(reader, OPEN, staff, now),
    readClosedRows(reader, CLOSED_WINDOW),
  ]);
  if (open.status === "rejected") throw open.reason;
  const closedRows = closed.status === "fulfilled" ? closed.value : [];
  const loaded = [...open.value, ...closedRows];

  /* An address naming a request Home did not load, a closed one past the window that an
     Activity row or an older link points at, still opens its record: that one request is read
     and rides along. Null when it is already here, does not exist, or the read fails. */
  const id = z.uuid().safeParse(linked);
  const extra =
    !id.success || loaded.some((row) => row.id === id.data)
      ? null
      : await readWorkedRow(reader, id.data, staff, now).catch(() => null);
  return {
    names: staff.names,
    closedCapped: closedRows.length === CLOSED_WINDOW,
    rows: [
      ...open.value,
      ...closedRows.map((row) => closedAsWorked(row)),
      ...(extra === null ? [] : [extra.status === "closed" ? closedAsWorked(extra) : extra]),
    ],
  };
}

export async function readHomeList(
  actor: Actor,
  { linked, now }: Readonly<{ linked: string | readonly string[] | undefined; now: Date }>,
  reader?: FhirReader,
): Promise<HomeList> {
  try {
    const fhir = reader ?? (await staffReader());
    const { rows, names, closedCapped } = await consistently(fhir, async () =>
      readLines(fhir, linked, now),
    );
    await recordAccess(actor.id, { action: "requests.list", count: rows.length });
    return { lines: rows.map((row) => lineFor(row, now, names)), closedCapped };
  } catch (error) {
    logFailure("home list", error);
    return { lines: null, closedCapped: false };
  }
}
