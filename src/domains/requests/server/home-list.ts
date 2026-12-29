import "server-only";

import { z } from "zod";

import type { RequestLocation } from "@/domains/practice/request-locations";
import {
  formatPhoneForDisplay,
  formatReceived,
  LOCATION_LABELS,
  telHref,
  TIME_LABELS,
} from "@/domains/requests/contract/format";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import type { RequestTime } from "@/domains/requests/contract/intake";
import {
  ATTENTION_BUCKETS,
  presentationStatus,
  STATUS_STATES,
} from "@/domains/requests/contract/workflow";
import type { AttentionBucket, RequestStatus } from "@/domains/requests/contract/workflow";
import {
  authorEmail,
  displayNameOrEmail,
  NO_STAFF,
  readStaffDirectory,
} from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { recordAccess } from "@/platform/medplum/access-evidence";
import { logFailure, MedplumFailure } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";
import { practiceDayNumber, previousBusinessMorningBoundary } from "@/platform/time/business-time";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/practice-clock";
import { cardDay, monthDay } from "@/platform/time/week-calendar";

import { readRequesters } from "./request-intake";
import { fromTask, inStates, isRequest, REQUEST_TASKS } from "./request-task";
import type { StoredRequest } from "./request-task";

/* Home's list, single-request Home line, and shared attention-ordered queue rows: every display
   string is assembled against one clock on the server so SSR and hydration agree. */

export interface WorkedQueueRow {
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
  readonly version: string;
  readonly patientId: string | null;
  readonly bucket: AttentionBucket;
  readonly lastActivityAt: string | null;
  readonly lastActivityBy: string | null;
}

const contactedFollowUp = (row: Readonly<Pick<WorkedQueueRow, "follow_up_at" | "status">>) =>
  row.status === "contacted" ? row.follow_up_at : null;

function assignBucket(
  status: RequestStatus,
  followUpAt: string | null,
  createdAt: string,
  lastActivityAt: string | null,
  boundaryMs: number,
  now: Date,
): AttentionBucket {
  if (status !== "contacted") return status;
  if (followUpAt !== null) {
    return practiceDayNumber(new Date(followUpAt)) <= practiceDayNumber(now)
      ? "follow_up"
      : "upcoming";
  }
  return Date.parse(lastActivityAt ?? createdAt) < boundaryMs ? "stale" : "upcoming";
}

function compareWithinBucket(a: Readonly<WorkedQueueRow>, b: Readonly<WorkedQueueRow>): number {
  switch (a.bucket) {
    case "new":
      return Date.parse(a.created_at) - Date.parse(b.created_at);
    case "follow_up":
      return Date.parse(a.follow_up_at!) - Date.parse(b.follow_up_at!);
    case "stale":
      return (
        Date.parse(a.lastActivityAt ?? a.created_at) - Date.parse(b.lastActivityAt ?? b.created_at)
      );
    case "upcoming": {
      const [aFollow, bFollow] = [contactedFollowUp(a), contactedFollowUp(b)];
      if (aFollow === null && bFollow === null) {
        return Date.parse(b.created_at) - Date.parse(a.created_at);
      }
      if (aFollow === null) return 1;
      if (bFollow === null) return -1;
      return (
        Date.parse(aFollow) - Date.parse(bFollow) ||
        Date.parse(b.created_at) - Date.parse(a.created_at)
      );
    }
    case "scheduled":
    case "closed":
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    default:
      return 0;
  }
}

/** Projects stored requests into attention-ordered queue rows with bucket and last actor. */
async function projectRows(
  reader: FhirReader,
  requests: readonly StoredRequest[],
  staff: StaffDirectory | null,
  now: Date,
): Promise<readonly WorkedQueueRow[]> {
  const requesters = await readRequesters(reader, requests);
  const boundaryMs = previousBusinessMorningBoundary(now).getTime();
  return requests
    .toSorted((a, b) => a.id.localeCompare(b.id))
    .map((request): WorkedQueueRow => {
      const requester = requesters.get(request.id);
      if (requester === undefined) throw new MedplumFailure("integrity");
      const status = presentationStatus(request.work.state);
      const last = staff === null ? null : request.activity;
      const lastActivityAt = last?.at ?? null;
      const by = last?.by ?? null;
      return {
        id: request.id,
        name: requester.name,
        phone: requester.phone,
        email: requester.email,
        location: request.location,
        preferredTime: request.preferredTime,
        locale: request.locale,
        status,
        created_at: request.receivedAt,
        follow_up_at: request.work.callAgainAt,
        version: String(request.version),
        patientId: request.patientId,
        bucket:
          staff === null
            ? "closed"
            : assignBucket(
                status,
                request.work.callAgainAt,
                request.receivedAt,
                lastActivityAt,
                boundaryMs,
                now,
              ),
        lastActivityAt,
        lastActivityBy: by === null || staff === null ? null : authorEmail(staff, by),
      };
    })
    .toSorted((a, b) =>
      staff === null
        ? 0
        : ATTENTION_BUCKETS.indexOf(a.bucket) - ATTENTION_BUCKETS.indexOf(b.bucket) ||
          compareWithinBucket(a, b),
    );
}

/** Every request with one of these statuses, in attention order. */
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
  return projectRows(
    reader,
    matches.map((task) => fromTask(task)),
    staff,
    now,
  );
}

async function readWorkedRow(
  reader: FhirReader,
  requestId: string,
  staff: StaffDirectory,
  now: Date,
): Promise<WorkedQueueRow | null> {
  const task = await reader.read("Task", requestId);
  if (task === null || !isRequest(task)) return null;
  return (await projectRows(reader, [fromTask(task)], staff, now)).at(0) ?? null;
}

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
  staff: StaffDirectory,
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

const CLOSED_WINDOW = 60;
const OPEN = ["new", "contacted", "scheduled"] as const;

interface HomeList {
  /** Null when the open requests could not be read: never an empty day. */
  readonly lines: HomeLine[] | null;
  /** True when older closed requests exist past the window. */
  readonly closedCapped: boolean;
}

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
    reader
      .some(
        "Task",
        {
          ...REQUEST_TASKS,
          "business-status": inStates(["closed"]),
          _sort: "-authored-on,_id",
        },
        { count: CLOSED_WINDOW },
      )
      .then(async ({ matches }) =>
        projectRows(
          reader,
          matches.map((task) => fromTask(task)),
          null,
          now,
        ),
      ),
  ]);
  if (open.status === "rejected") throw open.reason;
  const closedRows = closed.status === "fulfilled" ? closed.value : [];
  const loaded = [...open.value, ...closedRows];

  const id = z.uuid().safeParse(linked);
  const extra =
    !id.success || loaded.some((row) => row.id === id.data)
      ? null
      : await readWorkedRow(reader, id.data, staff, now).catch(() => null);
  const extraRow =
    extra === null
      ? []
      : [
          extra.status === "closed"
            ? { ...extra, bucket: "closed" as const, lastActivityAt: null, lastActivityBy: null }
            : extra,
        ];
  return {
    ok: true as const,
    lines: [...loaded, ...extraRow].map((row) => lineFor(row, now, staff.names)),
    closedCapped: closedRows.length === CLOSED_WINDOW,
  };
}

export async function readHomeList(
  actor: Actor,
  { linked, now }: Readonly<{ linked: string | readonly string[] | undefined; now: Date }>,
  reader?: FhirReader,
): Promise<HomeList> {
  const result = await answerRead(actor, {
    action: "requests.list",
    reader,
    assemble: async (fhir) => readLines(fhir, linked, now),
    shows: ({ lines }) => ({ count: lines.length }),
  });
  return result.ok
    ? { lines: result.lines, closedCapped: result.closedCapped }
    : { lines: null, closedCapped: false };
}
