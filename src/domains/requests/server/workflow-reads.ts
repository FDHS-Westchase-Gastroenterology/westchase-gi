import "server-only";

import { z } from "zod";

import {
  CONTACT_COMPLETION_REASON,
  parseContactCompletionResult,
} from "@/domains/requests/contract/contact-completion";
import type { HistoryEntry, RequestWorkSurface } from "@/domains/requests/contract/workflow";
import {
  UNDO_WINDOW_MINUTES,
  normalizeRequestState,
  parseClosureReason,
  parseContactOutcome,
  parseWorkflowCommandKind,
  storedRequestStateSchema,
} from "@/domains/requests/contract/workflow";
import type { ServiceClient } from "@/platform/database/service-client";
import { asJsonObject, asJsonString, jsonSchema } from "@/platform/json";

const versionSchema = z.union([z.number(), z.string()]);

const requestWorkRowSchema = z.object({
  id: z.string(),
  status: storedRequestStateSchema,
  version: versionSchema,
  follow_up_at: z.string().nullable(),
  record_handoff_at: z.string().nullable(),
  appointment_at: z.string().nullable().optional(),
  closed_at: z.string().nullable(),
  closure_reason: z.string().nullable(),
  legacy_review_required: z.boolean(),
  created_at: z.string(),
});

const transitionRowSchema = z.object({
  id: z.string(),
  from_state: z.string(),
  to_state: z.string(),
  command: z.string(),
  actor_email: z.string(),
  occurred_at: z.string(),
  reason_code: z.string().nullable().optional(),
  call_again_at: z.string().nullable().optional(),
  appointment_at: z.string().nullable().optional(),
  compensates_transition_id: z.string().nullable().optional(),
  provenance: z.string(),
});

const eventRowSchema = z.object({
  id: z.string(),
  type: z.string(),
  recipient: z.string().nullable().optional(),
  status: z.string(),
  meta: jsonSchema,
  created_at: z.string(),
});

function presentId(id: string | null | undefined): id is string {
  return id !== null && id !== undefined && id !== "";
}

/* The columns every work-surface read selects. The batched full-record read
   selects the same columns plus `request_id`, so both paths hand the pure
   composition below the same rows. */
export const REQUEST_WORK_COLUMNS =
  "id,status,version,follow_up_at,record_handoff_at,appointment_at,closed_at,closure_reason,legacy_review_required,created_at";
export const REQUEST_TRANSITION_COLUMNS =
  "id,from_state,to_state,command,actor_email,occurred_at,reason_code,call_again_at,appointment_at,compensates_transition_id,provenance";
export const REQUEST_EVENT_COLUMNS = "id,type,recipient,status,meta,created_at";

export interface WorkSurfaceRows {
  readonly requestId: string;
  /** The `requests` row, read with at least REQUEST_WORK_COLUMNS. */
  readonly request: unknown;
  /** The request's transitions, newest first. */
  readonly transitions: readonly unknown[];
  /** The request's events, newest first. */
  readonly events: readonly unknown[];
  /** The clock the undo window is measured against. */
  readonly now: Date;
}

export async function fetchRequestWorkSurface(
  requestId: string,
  db: ServiceClient,
): Promise<RequestWorkSurface | null> {
  const [request, transitions, events] = await Promise.all([
    db.from("requests").select(REQUEST_WORK_COLUMNS).eq("id", requestId).maybeSingle(),
    db
      .from("request_transitions")
      .select(REQUEST_TRANSITION_COLUMNS)
      .eq("request_id", requestId)
      .order("occurred_at", { ascending: false }),
    db
      .from("request_events")
      .select(REQUEST_EVENT_COLUMNS)
      .eq("request_id", requestId)
      .order("created_at", { ascending: false }),
  ]);
  if (request.error || transitions.error || events.error)
    throw new Error("Request work surface read failed");
  if (request.data === null) return null;
  const rawTransitions = z.array(z.unknown()).safeParse(transitions.data);
  const rawEvents = z.array(z.unknown()).safeParse(events.data);
  return composeRequestWorkSurface({
    requestId,
    request: request.data,
    transitions: rawTransitions.success ? rawTransitions.data : [],
    events: rawEvents.success ? rawEvents.data : [],
    now: new Date(),
  });
}

/**
 * The work surface from rows already read: the single-request read above and
 * the batched full-record read both call this, so a request composes the same
 * history whichever path read it. Throws on an invalid request row or an
 * invalid contact-completion history line, exactly as the read always has.
 */
export function composeRequestWorkSurface(rows: WorkSurfaceRows): RequestWorkSurface {
  const { requestId, now } = rows;
  const requestRow = requestWorkRowSchema.safeParse(rows.request);
  if (!requestRow.success) throw new Error("Invalid request state");
  const state = requestRow.data.status;

  const transitionRows: z.infer<typeof transitionRowSchema>[] = [];
  for (const raw of rows.transitions) {
    const parsed = transitionRowSchema.safeParse(raw);
    if (parsed.success) transitionRows.push(parsed.data);
  }

  const compensated = new Set<string>();
  for (const row of transitionRows) {
    if (presentId(row.compensates_transition_id)) compensated.add(row.compensates_transition_id);
  }
  const eventRows: z.infer<typeof eventRowSchema>[] = [];
  for (const raw of rows.events) {
    const parsed = eventRowSchema.safeParse(raw);
    if (parsed.success) eventRows.push(parsed.data);
  }
  const creationEvent = eventRows.find((event) => event.type === "created");
  const creationMeta = creationEvent === undefined ? null : asJsonObject(creationEvent.meta);
  const creationOrigin =
    creationMeta !== null && asJsonString(creationMeta.origin) === "staff" ? "staff" : "website";
  const history: HistoryEntry[] = [
    { kind: "created", origin: creationOrigin, at: requestRow.data.created_at },
  ];
  for (const row of transitionRows) {
    /* A transition whose state fails to parse still counts as the latest row
       and still marks the row it compensates; only its history line is skipped. */
    const from = normalizeRequestState(row.from_state);
    const to = normalizeRequestState(row.to_state);
    if (from === null || to === null) continue;
    if (row.command === "undo_latest_transition")
      history.push({
        kind: "undo",
        id: row.id,
        restoredState: to,
        actor: row.actor_email,
        at: row.occurred_at,
      });
    else if (row.command === "classify_legacy_closure")
      history.push({
        kind: "legacy_classified",
        id: row.id,
        to,
        actor: row.actor_email,
        at: row.occurred_at,
      });
    else if (row.command === "record_contact_and_close") {
      const outcome = parseContactCompletionResult(row.reason_code);
      if (outcome === null || to !== "closed" || (from !== "new" && from !== "contacted"))
        throw new Error("Invalid contact completion history");
      history.push({
        kind: "contact_completed",
        id: row.id,
        outcome,
        closureReason: CONTACT_COMPLETION_REASON,
        from,
        to,
        undone: compensated.has(row.id),
        actor: row.actor_email,
        at: row.occurred_at,
      });
    } else {
      const command = parseWorkflowCommandKind(row.command);
      if (command === null) continue;
      history.push({
        kind: "transition",
        id: row.id,
        command,
        from,
        to,
        closureReason:
          row.reason_code === null || row.reason_code === undefined
            ? null
            : parseClosureReason(row.reason_code),
        callAgainAt: row.call_again_at ?? null,
        appointmentAt: row.appointment_at ?? null,
        undone: compensated.has(row.id),
        actor: row.actor_email,
        at: row.occurred_at,
      });
    }
  }
  for (const event of eventRows) {
    const record = asJsonObject(event.meta);
    if (event.type === "note")
      history.push({
        kind: "note",
        id: event.id,
        text: record === null ? "" : (asJsonString(record.text) ?? ""),
        actor:
          record === null
            ? "Unknown staff"
            : (asJsonString(record.author_email) ?? "Unknown staff"),
        at: event.created_at,
      });
    else if (event.type === "contact_attempt" || event.type === "call_outcome") {
      const rawOutcome = record === null ? null : asJsonString(record.outcome);
      const outcome = rawOutcome === null ? null : parseContactOutcome(rawOutcome);
      if (outcome !== null)
        history.push({
          kind: "contact_attempt",
          id: event.id,
          outcome,
          callAgainAt: record === null ? null : asJsonString(record.follow_up_at),
          actor:
            record === null
              ? "Unknown staff"
              : (asJsonString(record.author_email) ?? "Unknown staff"),
          at: event.created_at,
        });
    } else if (event.type === "notification")
      history.push({
        kind: "delivery",
        id: event.id,
        recipient: event.recipient ?? "",
        accepted: event.status === "accepted",
        at: event.created_at,
      });
  }
  history.sort((a, b) => b.at.localeCompare(a.at));
  const latest = transitionRows.at(0);
  const expires =
    latest === undefined
      ? null
      : new Date(new Date(latest.occurred_at).getTime() + UNDO_WINDOW_MINUTES * 60000);
  const latestCommand = latest === undefined ? null : parseWorkflowCommandKind(latest.command);
  const closureReason =
    requestRow.data.closure_reason === null
      ? null
      : parseClosureReason(requestRow.data.closure_reason);
  return {
    id: requestId,
    state,
    version: Number(requestRow.data.version),
    legacyReviewRequired: requestRow.data.legacy_review_required,
    callAgainAt: requestRow.data.follow_up_at,
    bookingConfirmedAt: requestRow.data.record_handoff_at,
    appointmentAt: requestRow.data.appointment_at ?? null,
    closedAt: requestRow.data.closed_at,
    closureReason,
    undo:
      latest !== undefined &&
      latestCommand !== null &&
      latest.provenance === "staff" &&
      latestCommand !== "undo_latest_transition" &&
      latestCommand !== "classify_legacy_closure" &&
      expires !== null &&
      expires >= now
        ? {
            transitionId: latest.id,
            command: latestCommand,
            occurredAt: latest.occurred_at,
            expiresAt: expires.toISOString(),
          }
        : null,
    history,
  };
}
