import "server-only";

import { z } from "zod";

import {
  formatPhoneForDisplay,
  formatReceived,
  LOCATION_LABELS,
  telHref,
  TIME_LABELS,
} from "@/domains/requests/contract/format";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import {
  displayNameOrEmail,
  NO_STAFF,
  readStaffDirectory,
} from "@/domains/staff/server/staff-directory";
import { recordAccess } from "@/platform/medplum/access-evidence";
import { logFailure } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";
import { practiceDayNumber } from "@/platform/time/business-time";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/practice-clock";
import { cardDay, monthDay } from "@/platform/time/week-calendar";

import { readClosedRows, readRows, readWorkedRow } from "./queue";
import type { QueueRow, WorkedQueueRow } from "./queue";

/* Home's list and single-request Home line: every display string assembled against one clock on
   the server, so SSR and hydration agree. */

function rel(ms: number, nowMs: number): string {
  const delta = Math.max(0, nowMs - ms);
  if (delta < HOUR_MS) return `${Math.max(1, Math.round(delta / MINUTE_MS))} min ago`;
  if (delta < DAY_MS) return `${Math.round(delta / HOUR_MS)} hr ago`;
  const days = Math.round(delta / DAY_MS);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

function initialsOf(name: string): string {
  const tokens = name.split(/[\s._@-]+/u).filter((token) => token !== "");
  if (tokens.length === 0) return "—";
  return `${tokens[0]?.charAt(0) ?? ""}${tokens.length > 1 ? (tokens[1]?.charAt(0) ?? "") : ""}`.toUpperCase();
}

function lineFor(
  row: Readonly<WorkedQueueRow>,
  now: Date,
  nameMap: ReadonlyMap<string, string>,
): HomeLine {
  const nowMs = now.getTime();
  const createdMs = Date.parse(row.created_at);
  let timing: string;
  let stamp: HomeLine["stamp"] = null;
  let followUp: HomeLine["followUp"] = null;

  switch (row.bucket) {
    case "new":
      timing = `Received ${rel(createdMs, nowMs)}`;
      break;
    case "follow_up": {
      const due = new Date(row.follow_up_at ?? row.created_at);
      const overdue = practiceDayNumber(due) < practiceDayNumber(now);
      timing = overdue ? `Overdue since ${monthDay(due)}` : "Due today";
      if (overdue) stamp = "Overdue";
      followUp = overdue ? "overdue" : "due_today";
      break;
    }
    case "upcoming":
      if (row.follow_up_at === null) {
        timing = `Last activity ${rel(Date.parse(row.lastActivityAt ?? row.created_at), nowMs)}`;
        followUp = "needs_date";
      } else {
        timing = `Back ${cardDay(row.follow_up_at)}`;
        followUp = "upcoming";
      }
      break;
    case "stale":
      timing = `Last activity ${rel(Date.parse(row.lastActivityAt ?? row.created_at), nowMs)}`;
      followUp = "needs_date";
      break;
    case "scheduled":
      timing = "Handed off";
      break;
    case "closed":
      timing = "Closed";
      break;
  }

  const actorName =
    row.lastActivityBy === null ? null : displayNameOrEmail(nameMap, row.lastActivityBy);
  return {
    id: row.id,
    version: row.version,
    patientId: row.patientId,
    name: row.name,
    phoneDisplay: formatPhoneForDisplay(row.phone),
    phoneDigits: row.phone.replaceAll(/\D/gu, ""),
    tel: telHref(row.phone),
    status: row.status,
    bucket: row.bucket,
    location: row.location,
    createdAtMs: createdMs,
    pref: `${LOCATION_LABELS[row.location]} · ${TIME_LABELS[row.preferredTime]}`,
    timing,
    stamp,
    followUp,
    receivedRel: rel(createdMs, nowMs),
    receivedFull: formatReceived(row.created_at),
    actorName,
    actorInitials: actorName === null ? null : initialsOf(actorName),
    lastActivityRel:
      row.lastActivityAt === null ? null : rel(Date.parse(row.lastActivityAt), nowMs),
    followUpSet: row.follow_up_at !== null,
  };
}

/** Builds a single request's Home line inside an existing consistent read snapshot. */
export async function homeLineIn(
  reader: FhirReader,
  requestId: string,
  staff: Awaited<ReturnType<typeof readStaffDirectory>>,
  now: Date,
): Promise<HomeLine | null> {
  const row = await readWorkedRow(reader, requestId, staff, now);
  return row === null ? null : lineFor(row, now, staff.names);
}

/** Reads one request and builds the Home line the sheet opens with, or null if absent. */
export async function readHomeLine(
  actor: Actor,
  requestId: string,
  now: Date,
  reader?: FhirReader,
): Promise<HomeLine | null> {
  const fhir = reader ?? (await staffReader());
  const line = await consistently(fhir, async () =>
    homeLineIn(fhir, requestId, await readStaffDirectory(fhir), now),
  );
  if (line !== null) {
    await recordAccess(actor.id, { action: "request.read", about: `Task/${requestId}` });
  }
  return line;
}

/* The closed tail rides along so `status: Closed` is a real slice, windowed
   because home is a working surface, not the archive. */
const CLOSED_WINDOW = 60;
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
