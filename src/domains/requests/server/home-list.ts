import "server-only";

import { z } from "zod";

import type { HomeLine } from "@/domains/requests/contract/home-line";
import { fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import type { ServiceClient } from "@/platform/database/service-client";
import type { Actor } from "@/platform/session/auth";

import { lineFor } from "./home-line-for";
import { fetchAttentiveOpenRows, fetchClosedRows, fetchWorkedRow } from "./queue";
import type { QueueRow, WorkedQueueRow } from "./queue";

/* Home's list: every open request in attention order, then the newest closed ones. Every
   display string is assembled against the caller's one clock, so SSR and hydration agree. */

/* The closed tail rides along so `status: Closed` is a real slice, windowed
   because home is a working surface, not the archive. */
const CLOSED_WINDOW = 60;

export interface HomeList {
  /** Null when the open requests could not be read: never an empty day. */
  readonly lines: HomeLine[] | null;
  /** True when older closed requests exist past the window. */
  readonly closedCapped: boolean;
}

function closedAsWorked(row: Readonly<QueueRow>): WorkedQueueRow {
  return { ...row, bucket: "closed", lastActivityAt: null, lastActivityBy: null };
}

/* An address naming a request Home did not load, a closed one past the window that an
   Activity row or an older link points at, still opens its record: that one request is read
   and rides along. Null when it is already here, does not exist, or the read fails. */
async function linkedRequest(
  param: string | readonly string[] | undefined,
  loaded: readonly Readonly<QueueRow>[],
  now: Date,
  db?: ServiceClient,
): Promise<WorkedQueueRow | null> {
  const id = z.uuid().safeParse(param);
  if (!id.success || loaded.some((row) => row.id === id.data)) return null;
  try {
    const row = await fetchWorkedRow(id.data, now, db);
    if (row === null) return null;
    return row.status === "closed" ? closedAsWorked(row) : row;
  } catch {
    return null;
  }
}

/* The reads settle independently: a failed closed read narrows the list rather than blanking
   it, and a failed name read shows staff emails instead of names. */
export async function readHomeList(
  actor: Actor,
  { linked, now }: Readonly<{ linked: string | readonly string[] | undefined; now: Date }>,
  db?: ServiceClient,
): Promise<HomeList> {
  const [openRead, closedRead, staffRead] = await Promise.allSettled([
    fetchAttentiveOpenRows(actor, { now }, db),
    fetchClosedRows({ from: 0, limit: CLOSED_WINDOW }, db),
    fetchStaffNameMap(db),
  ]);
  const nameMap: ReadonlyMap<string, string> =
    staffRead.status === "fulfilled" ? staffRead.value : new Map<string, string>();
  const closedRows = closedRead.status === "fulfilled" ? closedRead.value : [];
  const closedCapped = closedRows.length === CLOSED_WINDOW;
  if (openRead.status === "rejected") return { lines: null, closedCapped };

  const linkedRow = await linkedRequest(linked, [...openRead.value, ...closedRows], now, db);
  return {
    lines: [
      ...openRead.value.map((row) => lineFor(row, now, nameMap)),
      ...closedRows.map((row) => lineFor(closedAsWorked(row), now, nameMap)),
      ...(linkedRow === null ? [] : [lineFor(linkedRow, now, nameMap)]),
    ],
    closedCapped,
  };
}
