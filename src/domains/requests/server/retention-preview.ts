import "server-only";

import { SYSTEM } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";
import { DAY_MS } from "@/platform/time/practice-clock";

import { fromTask, REQUEST_TASKS } from "./request-task";
import type { StoredRequest } from "./request-task";

/* What the practice's retention rules (ARCHITECTURE.md) would apply to today. It only counts and
   names; nothing here or in any job removes a record. A request that is open, held, unclassified
   or missing one of its times is protected, and so stays out of the eligible ones. */

const UNCONVERTED_DAYS = 180;

export interface RetentionPreview {
  /** Closed without an appointment, 180 days ago or longer. */
  readonly unconverted: readonly string[];
  /** Booked, with both the confirmation and the visit a year ago or longer. */
  readonly converted: readonly string[];
  readonly held: readonly string[];
  /** Closed before closing had an outcome. Staff have to classify them first. */
  readonly unclassified: readonly string[];
  /** Entries of the audit record older than six years, without those about held requests. */
  readonly audits: number;
}

const yearsBefore = (now: Date, years: number) => {
  const then = new Date(now);
  then.setUTCFullYear(then.getUTCFullYear() - years);
  return then.getTime();
};

const isPast = (at: string | null, limit: number) => at !== null && Date.parse(at) <= limit;

async function countAudits(
  reader: FhirReader,
  held: readonly string[],
  before: string,
): Promise<number> {
  const old = { date: `le${before}` };
  const count = async (params: Readonly<Record<string, string>>) =>
    (await reader.some("AuditEvent", params, { count: 1 })).total;
  const all = await count({ ...old, type: `${SYSTEM.audit}|business,${SYSTEM.audit}|access` });
  if (all === 0 || held.length === 0) return all;
  const kept = await reader.all("AuditEvent", {
    ...old,
    entity: held.map((id) => `Task/${id}`).join(","),
    _fields: "id",
  });
  return all - kept.matches.length;
}

export async function previewRetention(reader: FhirReader, now: Date): Promise<RetentionPreview> {
  const { matches: tasks } = await reader.all("Task", REQUEST_TASKS);
  const requests = tasks.map((task) => fromTask(task));
  const isHeld = ({ heldAt }: StoredRequest) => heldAt !== null;
  const isUnclassified = ({ work }: StoredRequest) => work.legacyReviewRequired;
  const idsOf = (matches: (request: StoredRequest) => boolean) =>
    requests.filter((request) => matches(request)).map(({ id }) => id);
  const eligible = (matches: (request: StoredRequest) => boolean) =>
    idsOf((one) => !isHeld(one) && !isUnclassified(one) && matches(one));

  const closedBefore = now.getTime() - UNCONVERTED_DAYS * DAY_MS;
  const yearAgo = yearsBefore(now, 1);
  const held = idsOf(isHeld);
  return {
    unconverted: eligible(
      ({ work }) => work.state === "closed" && isPast(work.closedAt, closedBefore),
    ),
    converted: eligible(
      ({ work }) =>
        work.state === "booked" &&
        isPast(work.bookingConfirmedAt, yearAgo) &&
        isPast(work.appointmentAt, yearAgo),
    ),
    held,
    unclassified: idsOf(isUnclassified),
    audits: await countAudits(reader, held, new Date(yearsBefore(now, 6)).toISOString()),
  };
}
