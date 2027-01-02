import { z } from "zod";

import { toCommunication } from "@/domains/notifications/server/deliveries";
import type { DeliveryStep } from "@/domains/notifications/server/deliveries";
import { readPractice as readOrganization } from "@/domains/notifications/server/practice-recipients";
import { CLOSURE_REASONS, parseContactOutcome } from "@/domains/requests/contract/workflow";
import { saveRequest } from "@/domains/requests/server/commands";
import { addAnswers } from "@/domains/requests/server/request-intake";
import { fromTask, toTask } from "@/domains/requests/server/request-task";
import type {
  Decision,
  EarlierCall,
  RequestNote,
  RequestWork,
} from "@/domains/requests/server/request-task";
import { toHold } from "@/domains/requests/server/retention";
import { asJsonString } from "@/platform/json";

import { legacyId } from "../crosswalk";
import { inSteps, inTimeOrder } from "../engine";
import type { Move, Step, Unit } from "../engine";
import { authorOf } from "../people";
import type { People } from "../people";
import { instant, requestState } from "../schema";
import type { Row } from "../schema";

/* Appointment requests, each with everything staff did about it: what they decided, what they
   noted, the calls they made, the legal hold it is under and the emails it led to. */

type RequestRow = Row<"requests">;
type EventRow = Row<"request_events">;

const at = instant.nullish().transform((value) => value ?? null);
const text = z
  .string()
  .nullish()
  .transform((value) => value ?? null);
/** Where a request stood before a decision. The earliest ones say less than later ones. */
const priorSchema: z.ZodType<RequestWork> = z.object({
  state: requestState,
  callAgainAt: at,
  bookingConfirmedAt: at,
  appointmentAt: at,
  closedAt: at,
  closureReason: z
    .enum(CLOSURE_REASONS)
    .nullish()
    .transform((value) => value ?? null),
  closureDisposition: text,
  closureProvenance: text,
  legacyReviewRequired: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
});

const ATTEMPT = "record_contact_attempt";

/** A decision, with the day to call again. After an attempt to call, only the event beside the
 * decision had that day. */
const toDecision = (
  row: Row<"request_transitions">,
  attempt: EventRow | undefined,
  people: People,
): Decision => ({
  id: row.id,
  command: row.command,
  from: row.from_state,
  to: row.to_state,
  reason: row.reason_code,
  callAgainAt: attempt === undefined ? row.call_again_at : at.parse(attempt.meta.follow_up_at),
  appointmentAt: row.appointment_at,
  undoes: row.compensates_transition_id,
  provenance: row.provenance,
  version: row.resulting_version,
  prior: priorSchema.parse(row.prior_snapshot),
  at: row.occurred_at,
  by: people.author(null, row.actor_email),
});

const toNote = (event: EventRow, people: People): RequestNote => ({
  id: event.id,
  by: people.author(null, authorOf(event)),
  at: event.created_at,
  text: asJsonString(event.meta.text) ?? "",
});

/** A call from before calls were decisions. One with another outcome than a call can have is told
 * by the decision it led to, as it always was. */
function toEarlierCall(event: EventRow, people: People): readonly EarlierCall[] {
  const outcome = parseContactOutcome(asJsonString(event.meta.outcome) ?? "");
  if (outcome === null) return [];
  return [
    {
      id: event.id,
      outcome,
      callAgainAt: at.parse(event.meta.follow_up_at),
      by: people.author(null, authorOf(event)),
      at: event.created_at,
    },
  ];
}

const toWork = (row: RequestRow): RequestWork => ({
  state: row.status,
  callAgainAt: row.follow_up_at,
  bookingConfirmedAt: row.record_handoff_at,
  appointmentAt: row.appointment_at,
  closedAt: row.closed_at,
  closureReason: row.closure_reason,
  closureDisposition: row.closure_disposition,
  closureProvenance: row.closure_provenance,
  legacyReviewRequired: row.legacy_review_required,
});

function linkMaps(source: Move["source"]) {
  return {
    booked: new Map(
      source
        .rows("appointments")
        .filter((visit) => visit.status !== "cancelled" && visit.request_workflow_managed)
        .map((visit) => [visit.source_request_id, visit.id]),
    ),
    links: new Map(source.rows("patient_request_links").map((row) => [row.request_id, row])),
  };
}

function requestSteps({ source, ids, people }: Move, includeLinks: boolean): readonly Step[] {
  const { booked, links } = includeLinks
    ? linkMaps(source)
    : {
        booked: new Map<string | null, string>(),
        links: new Map<string, Row<"patient_request_links">>(),
      };
  const transitions = Map.groupBy(
    source
      .rows("request_transitions")
      .toSorted((a, b) => a.resulting_version - b.resulting_version),
    (row) => row.request_id,
  );
  const events = Map.groupBy(
    source.rows("request_events").toSorted(
      inTimeOrder(
        (row) => row.created_at,
        (row) => row.id,
      ),
    ),
    (row) => row.request_id,
  );
  const takers = new Map(
    source
      .rows("audit_log")
      .filter(({ action, entity_id: id }) => action === "request.create" && id !== null)
      .map((row) => [row.entity_id, row.actor_email]),
  );

  return inSteps(source.rows("requests"), 40).map((rows): Step => (tx) => {
    for (const row of rows) {
      const own = events.get(row.id) ?? [];
      const isStaffs = own.some(({ type, meta }) => type === "created" && meta.origin === "staff");
      const takenBy = isStaffs ? people.author(null, takers.get(row.id) ?? null) : null;
      const answers = {
        name: row.name,
        phone: row.phone,
        email: row.email ?? "",
        location: row.location,
        time: row.preferred_time,
        message: row.message ?? undefined,
        locale: row.locale,
        sourcePath: row.source_path,
        takenBy,
      };
      // Both were written at once, so the attempts are in the same order on either side.
      const attempts = own.filter(({ type }) => type === "contact_attempt").values();
      const decisions = (transitions.get(row.id) ?? []).map((one) =>
        toDecision(one, one.command === ATTEMPT ? attempts.next().value : undefined, people),
      );
      const notes = own.filter(({ type }) => type === "note").map((one) => toNote(one, people));
      const earlierCalls = own
        .filter(({ type }) => type === "call_outcome")
        .flatMap((one) => toEarlierCall(one, people));
      const [latest = null] = [...decisions, ...notes, ...earlierCalls].toSorted((a, b) =>
        b.at.localeCompare(a.at),
      );
      const link = links.get(row.id);
      const task = toTask({
        version: row.version,
        work: toWork(row),
        decisions,
        notes,
        earlierCalls,
        receivedAt: row.created_at,
        ...addAnswers(tx, answers, row.created_at),
        locale: row.locale,
        location: row.location,
        preferredTime: row.preferred_time,
        patientId: link === undefined ? null : ids.get("Patient", link.patient_id),
        link:
          link === undefined
            ? null
            : { at: link.linked_at, by: people.author(link.linked_by, null) },
        appointmentId: includeLinks ? ids.find("Appointment", booked.get(row.id) ?? null) : null,
        activity: latest ?? (takenBy === null ? null : { at: row.created_at, by: takenBy }),
        heldAt: row.retention_hold_at,
      });
      const reference = tx.create({ ...task, identifier: [legacyId(row.id)], id: undefined });
      ids.promise("Task", row.id, reference);
      if (row.retention_hold_at !== null) {
        const hold = toHold(reference, {
          by: people.author(null, row.retention_hold_by),
          at: row.retention_hold_at,
          reason: row.retention_hold_reason ?? "",
        });
        tx.create({ ...hold, id: undefined });
      }
    }
  });
}

export const requests: Unit = {
  name: "requests",
  steps: (move) => requestSteps(move, false),
};

/** Final post-link request state, used during reconcile to dry-run requests and links in one pass. */
export const linkedRequests: Unit = {
  name: "requests",
  steps: (move) => requestSteps(move, true),
};

/** What was only known once patients and visits were there: whose request it is, and the visit it
 * was booked into. */
export const requestLinks: Unit = {
  name: "request links",
  steps: ({ source, reader, ids, people }) => {
    const { booked, links } = linkMaps(source);
    const linked = source
      .rows("requests")
      .filter(({ id }) => links.has(id) || booked.has(id))
      .map(({ id }) => id);
    return inSteps(linked, 40).map((former): Step => async (tx) => {
      const tasks = await reader.many(
        "Task",
        former.map((id) => ids.get("Task", id)),
      );
      const byId = new Map(tasks.map((task) => [task.id, fromTask(task)]));
      for (const id of former) {
        const request = byId.get(ids.get("Task", id));
        const link = links.get(id);
        if (request === undefined) throw new Error(`Request ${id} is gone`);
        saveRequest(tx, request, {
          ...request,
          patientId: link === undefined ? null : ids.get("Patient", link.patient_id),
          link:
            link === undefined
              ? null
              : { at: link.linked_at, by: people.author(link.linked_by, null) },
          appointmentId: ids.find("Appointment", booked.get(id) ?? null),
        });
      }
    });
  },
};

/* The emails about new requests. */

const REASONS: ReadonlyMap<string, string> = new Map([["timeout", "timed_out"]]);
/** Reasons that leave open whether the message went out. */
const OPEN_ENDS: ReadonlySet<string> = new Set(["lease_expired", "timed_out", "transport_failure"]);

const failed = (reason: string, attempts: number, settledAt: string): DeliveryStep => {
  const outcome = REASONS.get(reason) ?? reason;
  return {
    state: OPEN_ENDS.has(outcome) ? "unconfirmed" : "failed",
    attempts,
    settledAt,
    outcome,
  };
};

/** How a send ended, as its event tells it. */
const fromEvent = (event: EventRow, attempts: number): DeliveryStep =>
  event.status === "accepted"
    ? {
        state: "delivered",
        attempts,
        settledAt: event.created_at,
        outcome: "accepted",
        ...(event.provider_message_id === null
          ? {}
          : { providerMessage: event.provider_message_id }),
      }
    : failed(asJsonString(event.meta.reason) ?? "rejected", attempts, event.created_at);

/** How far a message got that no event tells of. */
function fromOutbox(row: Row<"notification_outbox">): DeliveryStep {
  const { attempts, updated_at: settledAt, normalized_outcome: outcome } = row;
  switch (row.status) {
    case "pending":
      return { state: "pending", attempts };
    case "processing":
      return failed("lease_expired", attempts, settledAt);
    case "delivered":
      return {
        state: "delivered",
        attempts,
        settledAt: row.delivered_at ?? settledAt,
        outcome: "accepted",
      };
    case "retry_pending":
      return {
        state: "retry_pending",
        attempts,
        dueAt: row.available_at,
        ...(outcome === null ? {} : { outcome }),
      };
    case "exhausted":
      return { state: "exhausted", attempts, settledAt, outcome: outcome ?? "rejected" };
    case "failed":
    default:
      return failed(outcome ?? "rejected", attempts, settledAt);
  }
}

const plain = (address: string | null) => (address ?? "").trim().toLowerCase();

export const deliveries: Unit = {
  name: "deliveries",
  steps: async ({ source, reader, ids }) => {
    const { id: practiceId } = await readOrganization(reader);
    const recipients = new Map(source.rows("notification_recipients").map((row) => [row.id, row]));
    const received = new Map(source.rows("requests").map((row) => [row.id, row.created_at]));
    const messageOf = (requestId: string, address: string) => `${requestId} ${address}`;
    const sends = source.rows("request_events").filter(({ type }) => type === "notification");
    // The last event about a message says how it ended; any before it was a try of its own.
    const last = new Map(
      sends
        .toSorted((a, b) => a.created_at.localeCompare(b.created_at))
        .map((event) => [messageOf(event.request_id, plain(event.recipient)), event]),
    );
    const told = new Set<string>();

    const kept = source.rows("notification_outbox").map((row) => {
      const recipient = recipients.get(row.recipient_id);
      const event = last.get(messageOf(row.request_id, plain(recipient?.email ?? null)));
      if (event !== undefined) told.add(event.id);
      return {
        requestId: row.request_id,
        recipient: { id: row.recipient_id, email: recipient?.email ?? "" },
        key: row.delivery_key,
        at: row.created_at,
        step: event === undefined ? fromOutbox(row) : fromEvent(event, Math.max(1, row.attempts)),
      };
    });
    const others = sends
      .filter(({ id }) => !told.has(id))
      .map((event) => ({
        requestId: event.request_id,
        recipient: { id: null, email: event.recipient ?? "" },
        key: event.id,
        at: received.get(event.request_id) ?? event.created_at,
        step: fromEvent(event, 1),
      }));

    return inSteps([...kept, ...others], 200).map((messages): Step => (tx) => {
      for (const { requestId, step, ...message } of messages) {
        const task = `Task/${ids.get("Task", requestId)}`;
        tx.create({ ...toCommunication({ ...message, task, practiceId }, step), id: undefined });
      }
    });
  },
};
