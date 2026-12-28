import "server-only";

import { readDeliveries } from "@/domains/notifications/server/deliveries";
import type { Delivery } from "@/domains/notifications/server/deliveries";
import type { FullRecord } from "@/domains/requests/contract/record";
import {
  CONTACT_COMPLETION_REASON,
  parseClosureReason,
  parseContactCompletionResult,
  parseContactOutcome,
} from "@/domains/requests/contract/workflow";
import type { HistoryEntry } from "@/domains/requests/contract/workflow";
import { authorEmail, readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { recordAccess } from "@/platform/medplum/access-evidence";
import { MedplumFailure } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";

import { readAnswers, readRequesters } from "./request-intake";
import { fromTask, inStates, isRequest, REQUEST_TASKS } from "./request-task";
import type { Decision, StoredRequest } from "./request-task";
import type { RequestWork } from "./workflow-rules";

/* Whole requests, for a read-only surface: what was sent, where it stands, and everything
   recorded about it. A record whose parts do not agree is a failed read, never a partial one. */

/** The history lines a decision leaves. A contact attempt leaves two: the call, and the move. */
function decisionEntries(
  decision: Decision,
  actor: string,
  undone: boolean,
): readonly HistoryEntry[] {
  const { id, command, from, to, at, callAgainAt, appointmentAt } = decision;
  if (command === "undo_latest_transition") {
    return [{ kind: "undo", id, restoredState: to, actor, at }];
  }
  if (command === "classify_legacy_closure") {
    return [{ kind: "legacy_classified", id, to, actor, at }];
  }
  if (command === "record_contact_and_close") {
    const outcome = parseContactCompletionResult(decision.reason ?? "");
    if (outcome === null || to !== "closed" || (from !== "new" && from !== "contacted")) {
      throw new MedplumFailure("integrity");
    }
    const closureReason = CONTACT_COMPLETION_REASON;
    return [{ kind: "contact_completed", id, outcome, closureReason, from, to, undone, actor, at }];
  }
  const move: HistoryEntry = {
    kind: "transition",
    id,
    command,
    from,
    to,
    closureReason: decision.reason === null ? null : parseClosureReason(decision.reason),
    callAgainAt,
    appointmentAt,
    undone,
    actor,
    at,
  };
  const outcome =
    command === "record_contact_attempt" ? parseContactOutcome(decision.reason ?? "") : null;
  return outcome === null
    ? [move]
    : [move, { kind: "contact_attempt", id: `${id}:call`, outcome, callAgainAt, actor, at }];
}

/** The history line of an email that has gone, or has failed to. */
function deliveryEntry({ id, state, destination, settledAt }: Delivery): readonly HistoryEntry[] {
  if (settledAt === null || state === "cancelled") return [];
  const outcome =
    state === "delivered" ? "accepted" : state === "unconfirmed" ? "unconfirmed" : "failed";
  return [{ kind: "delivery", id, recipient: destination, outcome, at: settledAt }];
}

function historyOf(
  request: StoredRequest,
  deliveries: readonly Delivery[],
  staff: StaffDirectory,
): readonly HistoryEntry[] {
  const undone = new Set(request.decisions.map((decision) => decision.undoes));
  return [
    { kind: "created", origin: request.origin, at: request.receivedAt } as const,
    ...request.decisions.flatMap((decision) =>
      decisionEntries(decision, authorEmail(staff, decision.by), undone.has(decision.id)),
    ),
    ...request.notes.map(({ id, text, by, at }) => ({
      kind: "note" as const,
      id,
      text,
      actor: authorEmail(staff, by),
      at,
    })),
    ...request.earlierCalls.map(({ id, outcome, callAgainAt, by, at }) => ({
      kind: "contact_attempt" as const,
      id,
      outcome,
      callAgainAt,
      actor: authorEmail(staff, by),
      at,
    })),
    ...deliveries.flatMap((delivery) => deliveryEntry(delivery)),
  ].toSorted((a, b) => b.at.localeCompare(a.at));
}

async function compose(
  reader: FhirReader,
  requests: readonly StoredRequest[],
): Promise<FullRecord[]> {
  const [requesters, answers, deliveries, staff] = await Promise.all([
    readRequesters(reader, requests),
    readAnswers(reader, requests),
    readDeliveries(
      reader,
      requests.map((request) => request.id),
    ),
    readStaffDirectory(reader),
  ]);
  return requests.map((request) => {
    const requester = requesters.get(request.id);
    const answer = answers.get(request.id);
    if (requester === undefined || answer === undefined) throw new MedplumFailure("integrity");
    const history = historyOf(request, deliveries.get(request.id) ?? [], staff);
    const actors = new Set(history.flatMap((entry) => ("actor" in entry ? [entry.actor] : [])));
    const { work } = request;
    return {
      id: request.id,
      version: String(request.version),
      state: work.state,
      ...requester,
      location: request.location,
      preferredTime: request.preferredTime,
      message: answer.message,
      createdAt: request.receivedAt,
      locale: request.locale,
      sourcePath: answer.sourcePath,
      callAgainAt: work.callAgainAt,
      bookingConfirmedAt: work.bookingConfirmedAt,
      appointmentAt: work.appointmentAt,
      closedAt: work.closedAt,
      closureReason: work.closureReason,
      legacyReviewRequired: work.legacyReviewRequired,
      history,
      actorNames: Object.fromEntries([...staff.names].filter(([email]) => actors.has(email))),
    };
  });
}

/**
 * Many full records from one moment. They come back in the order of `ids`; an id with no request
 * is left out, so a caller that needs every id compares lengths. Throws when anything is
 * unreadable. The caller records who sees them.
 */
export async function readFullRecords(
  reader: FhirReader,
  ids: readonly string[],
): Promise<FullRecord[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  return consistently(reader, async () => {
    const tasks = await reader.many("Task", unique);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    return compose(
      reader,
      unique.flatMap((id) => {
        const task = byId.get(id);
        return task === undefined || !isRequest(task) ? [] : [fromTask(task)];
      }),
    );
  });
}

/** Every full record that stands in one of these states, from one moment, in no set order. */
export async function readFullRecordsIn(
  reader: FhirReader,
  states: readonly RequestWork["state"][],
): Promise<FullRecord[]> {
  if (states.length === 0) return [];
  return consistently(reader, async () => {
    const { matches } = await reader.all("Task", {
      ...REQUEST_TASKS,
      "business-status": inStates(states),
    });
    return compose(
      reader,
      matches.map((task) => fromTask(task)),
    );
  });
}

/** One full record for a staff member, or null when there is none, with proof that they read it. */
export async function readFullRecord(
  actor: Actor,
  requestId: string,
  reader?: FhirReader,
): Promise<FullRecord | null> {
  const record = (await readFullRecords(reader ?? (await staffReader()), [requestId])).at(0);
  if (record === undefined) return null;
  await recordAccess(actor.id, { action: "request.read", about: `Task/${requestId}` });
  return record;
}
