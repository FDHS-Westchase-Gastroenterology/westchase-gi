import { toDelivery } from "@/domains/notifications/server/deliveries";
import { parseContactOutcome } from "@/domains/requests/contract/workflow";
import { readAnswers, readRequesters } from "@/domains/requests/server/request-intake";
import { fromTask, REQUEST_TASKS } from "@/domains/requests/server/request-task";
import { asJsonString } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { extensionOf, idFrom, identifierIn, instantIn, stringIn } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { authorIn } from "@/platform/session/member";

import { byId, compare, inOneOrder } from "../compare";
import type { Finding } from "../compare";
import type { Move } from "../engine";
import { authorOf } from "../people";
import type { People } from "../people";
import type { Row } from "../schema";
import { deliveries } from "../units/requests";
import { compareWritten } from "./written";

/* Appointment requests: what was asked, where each stands, everything staff did about it, and the
   emails it led to. */

const TIMES = ["callAgainAt", "bookingConfirmedAt", "appointmentAt", "closedAt"];
const WORDS = ["state", "closureReason", "closureDisposition", "closureProvenance"];

/** Where a request stood before a decision, whichever side says it. */
const priorFacts = (prior: JsonObject): Json => [
  ...WORDS.map((name) => prior[name] ?? null),
  ...TIMES.map((name) => {
    const time = asJsonString(prior[name]);
    return time === null ? null : new Date(time).toISOString();
  }),
  prior.legacyReviewRequired ?? false,
];

const linkFacts = (link: Row<"patient_request_links"> | undefined, staff: People): Json =>
  link === undefined ? null : { at: link.linked_at, by: { ...staff.author(link.linked_by, null) } };

/** The events that tell of a call that was tried. */
const CALLS: ReadonlySet<string> = new Set(["call_outcome", "contact_attempt"]);

const orNull = (text: string | null) => (text === null || text === "" ? null : text);

export async function compareRequests({
  source,
  reader,
  ids,
  people: staff,
}: Move): Promise<readonly Finding[]> {
  const [tasks, holds] = await Promise.all([
    reader.all("Task", REQUEST_TASKS),
    reader.all("Basic", { code: `${SYSTEM.record}|${RECORD.hold}` }),
  ]);
  const requests = tasks.matches.map((task) => fromTask(task));
  const [people, answers] = await Promise.all([
    readRequesters(reader, requests),
    readAnswers(reader, requests),
  ]);
  const holdsOf = Map.groupBy(holds.matches, ({ subject }) => idFrom(subject, "Task"));
  const transitions = Map.groupBy(source.rows("request_transitions"), (row) => row.request_id);
  const events = Map.groupBy(source.rows("request_events"), (row) => row.request_id);
  const links = new Map(source.rows("patient_request_links").map((row) => [row.request_id, row]));
  const visits = new Map(
    source
      .rows("appointments")
      .filter((row) => row.request_workflow_managed && row.status !== "cancelled")
      .map((row) => [row.source_request_id, row.id]),
  );
  /** Every call somebody made, with the day to call again. What led to no outcome a call can have
   * is told by the decision it led to. */
  const callsOf = (row: Row<"requests">) =>
    (events.get(row.id) ?? []).flatMap(({ type, meta }) => {
      const outcome = parseContactOutcome(asJsonString(meta.outcome) ?? "");
      if (outcome === null || !CALLS.has(type)) return [];
      const again = asJsonString(meta.follow_up_at);
      return [{ outcome, again: again === null ? null : new Date(again).toISOString() }];
    });
  const isStaffs = (row: Row<"requests">) =>
    (events.get(row.id) ?? []).some(
      ({ type, meta }) => type === "created" && meta.origin === "staff",
    );

  return [
    compare(
      "requests",
      source.rows("requests").map((row) => ({
        former: row.id,
        id: ids.find("Task", row.id),
        facts: {
          name: row.name,
          phone: row.phone,
          email: orNull(row.email),
          message: orNull(row.message),
          sourcePath: row.source_path,
          wishes: [row.locale, row.location, row.preferred_time],
          origin: isStaffs(row) ? "staff" : "website",
          state: row.status,
          version: row.version,
          times: [row.follow_up_at, row.record_handoff_at, row.appointment_at, row.closed_at],
          closure: [
            row.closure_reason,
            row.closure_disposition,
            row.closure_provenance,
            row.legacy_review_required,
          ],
          receivedAt: row.created_at,
          decisions: inOneOrder(
            (transitions.get(row.id) ?? []).map((one) => ({
              id: one.id,
              command: one.command,
              from: one.from_state,
              to: one.to_state,
              version: one.resulting_version,
              at: one.occurred_at,
              undoes: one.compensates_transition_id,
              reason: one.reason_code,
              provenance: one.provenance,
              prior: priorFacts(one.prior_snapshot),
              appointmentAt: one.appointment_at,
              by: { ...staff.author(null, one.actor_email) },
            })),
          ),
          notes: inOneOrder(
            (events.get(row.id) ?? [])
              .filter(({ type }) => type === "note")
              .map((note) => ({
                id: note.id,
                at: note.created_at,
                text: asJsonString(note.meta.text) ?? "",
                by: { ...staff.author(null, authorOf(note)) },
              })),
          ),
          calls: inOneOrder(callsOf(row)),
          patientId: ids.find("Patient", links.get(row.id)?.patient_id ?? null),
          link: linkFacts(links.get(row.id), staff),
          appointmentId: ids.find("Appointment", visits.get(row.id) ?? null),
          heldAt: row.retention_hold_at,
          holds:
            row.retention_hold_at === null
              ? []
              : [
                  {
                    at: row.retention_hold_at,
                    by: { ...staff.author(null, row.retention_hold_by) },
                    reason: row.retention_hold_reason ?? "",
                  },
                ],
        },
      })),
      byId(requests, (request) => {
        const { work } = request;
        const person = people.get(request.id);
        const sent = answers.get(request.id);
        return {
          name: person?.name ?? null,
          phone: person?.phone ?? null,
          email: person?.email ?? null,
          message: sent?.message ?? null,
          sourcePath: sent?.sourcePath ?? null,
          wishes: [request.locale, request.location, request.preferredTime],
          origin: request.origin,
          state: work.state,
          version: request.version,
          times: [work.callAgainAt, work.bookingConfirmedAt, work.appointmentAt, work.closedAt],
          closure: [
            work.closureReason,
            work.closureDisposition,
            work.closureProvenance,
            work.legacyReviewRequired,
          ],
          receivedAt: request.receivedAt,
          decisions: inOneOrder(
            request.decisions.map((one) => ({
              id: one.id,
              command: one.command,
              from: one.from,
              to: one.to,
              version: one.version,
              at: one.at,
              undoes: one.undoes,
              reason: one.reason,
              provenance: one.provenance,
              prior: priorFacts({ ...one.prior }),
              appointmentAt: one.appointmentAt,
              by: { ...one.by },
            })),
          ),
          notes: inOneOrder(
            request.notes.map(({ id, at, text, by }) => ({ id, at, text, by: { ...by } })),
          ),
          calls: inOneOrder([
            ...request.earlierCalls.map(({ outcome, callAgainAt: again }) => ({ outcome, again })),
            ...request.decisions
              .filter(({ command }) => command === "record_contact_attempt")
              .map(({ reason: outcome, callAgainAt: again }) => ({ outcome, again })),
          ]),
          patientId: request.patientId,
          link: request.link === null ? null : { at: request.link.at, by: { ...request.link.by } },
          appointmentId: request.appointmentId,
          heldAt: request.heldAt,
          holds: (holdsOf.get(request.id) ?? []).map((hold) => {
            const placed = extensionOf(hold, "hold-placed");
            return {
              at: instantIn(placed, "at"),
              by: { ...authorIn(extensionOf(placed, "by")?.valueReference) },
              reason: stringIn(placed, "reason"),
            };
          }),
        };
      }),
    ),
  ];
}

export async function compareDeliveries(move: Move): Promise<readonly Finding[]> {
  const { source, reader, ids } = move;
  const { matches } = await reader.all("Communication", {
    category: `${SYSTEM.delivery}|new-request`,
  });
  const addresses = new Map(
    source.rows("notification_recipients").map((row) => [row.id, row.email.trim().toLowerCase()]),
  );
  const sends = source.rows("request_events").filter(({ type }) => type === "notification");
  const nameOf = (requestId: string, address: string) =>
    `${ids.find("Task", requestId) ?? requestId} ${address.trim().toLowerCase()}`;
  const messages = new Map<string, { former: string; accepted: number; open: number }>();
  const note = (name: string, former: string, what: "accepted" | "none" | "open") => {
    const message = messages.get(name) ?? { former, accepted: 0, open: 0 };
    if (what !== "none") message[what] += 1;
    messages.set(name, message);
  };
  for (const { request_id: id, recipient, status } of sends) {
    note(nameOf(id, recipient ?? ""), id, status === "accepted" ? "accepted" : "none");
  }
  for (const row of source.rows("notification_outbox")) {
    const name = nameOf(row.request_id, addresses.get(row.recipient_id) ?? "");
    const isTold = messages.has(name);
    const isOpen = row.status === "pending" || row.status === "retry_pending";
    if (!isTold) {
      note(
        name,
        row.request_id,
        row.status === "delivered" ? "accepted" : isOpen ? "open" : "none",
      );
    }
  }
  const found = Map.groupBy(
    matches.map((record) => toDelivery(record)),
    ({ requestId, destination }) => `${requestId} ${destination.trim().toLowerCase()}`,
  );
  return [
    compare(
      "emails about requests",
      [...messages].map(([id, { former, accepted, open }]) => ({
        former,
        id,
        facts: { accepted, open },
      })),
      new Map(
        [...found].map(([name, own]) => [
          name,
          {
            accepted: own.filter(({ state }) => state === "delivered").length,
            open: own.filter(({ state }) => state === "pending" || state === "retry_pending")
              .length,
          },
        ]),
      ),
    ),
    await compareWritten(
      "what became of emails",
      {
        unit: deliveries,
        move,
        nameOf: (record) =>
          record.resourceType === "Communication"
            ? identifierIn(record.identifier, IDENTIFIER.delivery)
            : null,
      },
      matches,
    ),
  ];
}
