import "server-only";

import { z } from "zod";

import { resolveRequestCommand } from "@/domains/requests/contract/command-intent";
import type { RequestCommandInput } from "@/domains/requests/contract/command-intent";
import { decide } from "@/domains/requests/contract/machine";
import type { RequestSnapshot } from "@/domains/requests/contract/machine";
import type { CommandOutcome } from "@/domains/requests/contract/workflow";
import {
  COMMAND_REJECTIONS,
  WORKFLOW_COMMAND_KINDS,
  parseClosureReason,
  storedRequestStateSchema,
} from "@/domains/requests/contract/workflow";
import { attempt, call } from "@/platform/database/call";
import { signCommand, signText } from "@/platform/database/command-signature";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import type { Actor } from "@/platform/session/auth";

interface ExecuteInput {
  readonly requestId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly command: RequestCommandInput;
  readonly note?: string;
  readonly transitionId?: string;
}

const versionSchema = z.union([z.number(), z.string()]);

const receiptRowSchema = z.object({
  fingerprint: z.string(),
  result: z.unknown(),
});

const requestCommandRowSchema = z.object({
  status: storedRequestStateSchema,
  version: versionSchema,
  follow_up_at: z.string().nullable(),
  record_handoff_at: z.string().nullable(),
  appointment_at: z.string().nullable(),
  closed_at: z.string().nullable(),
  closure_reason: z.string().nullable(),
  legacy_review_required: z.boolean(),
});

/* The appointmentAt key is optional here on purpose: snapshots written before the
   portal owned the calendar do not carry it, and absent reads as null, which is
   the correct value to restore for them. Requiring it would make every in-flight
   request un-undoable the moment this deploys. */
const restoreSnapshotSchema = z.object({
  state: storedRequestStateSchema,
  callAgainAt: z.string().nullable(),
  bookingConfirmedAt: z.string().nullable(),
  appointmentAt: z.string().nullable().optional(),
  closedAt: z.string().nullable(),
  closureReason: z.string().nullable(),
  legacyReviewRequired: z.boolean(),
});

const undoWindowSchema = z.object({
  transitionId: z.string(),
  command: z.enum(WORKFLOW_COMMAND_KINDS),
  occurredAt: z.string(),
  expiresAt: z.string(),
});

const commandSuccessSchema = z.object({
  ok: z.literal(true),
  state: storedRequestStateSchema,
  version: versionSchema,
  callAgainAt: z.string().nullable(),
  appointmentAt: z.string().nullable().optional(),
  undo: undoWindowSchema.nullable(),
});

const commandFailureSchema = z.object({
  ok: z.literal(false),
  code: z.enum(COMMAND_REJECTIONS),
  current: z
    .object({
      state: storedRequestStateSchema,
      version: versionSchema,
    })
    .optional(),
});

const commandOutcomeSchema = z.union([commandSuccessSchema, commandFailureSchema]);

type CommandSuccessRow = z.infer<typeof commandSuccessSchema>;
type CommandFailureRow = z.infer<typeof commandFailureSchema>;
type RestoreSnapshotRow = z.infer<typeof restoreSnapshotSchema>;
type RequestCommandRow = z.infer<typeof requestCommandRowSchema>;

function finiteNumber(value: number | string): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function commandOutcomeFromRow(
  row: Readonly<CommandSuccessRow> | Readonly<CommandFailureRow>,
): CommandOutcome | null {
  if (row.ok) {
    const version = finiteNumber(row.version);
    if (version === null) return null;
    return {
      ok: true,
      state: row.state,
      version,
      callAgainAt: row.callAgainAt,
      appointmentAt: row.appointmentAt ?? null,
      undo: row.undo,
    };
  }
  const current = row.current;
  if (current === undefined) return { ok: false, code: row.code };
  const version = finiteNumber(current.version);
  if (version === null) return null;
  return { ok: false, code: row.code, current: { state: current.state, version } };
}

function requestSnapshotFromRow(row: Readonly<RequestCommandRow>): RequestSnapshot | null {
  const version = finiteNumber(row.version);
  if (version === null) return null;
  const closureReason = row.closure_reason === null ? null : parseClosureReason(row.closure_reason);
  if (row.closure_reason !== null && closureReason === null) return null;
  return {
    state: row.status,
    version,
    callAgainAt: row.follow_up_at,
    bookingConfirmedAt: row.record_handoff_at,
    appointmentAt: row.appointment_at,
    closedAt: row.closed_at,
    closureReason,
    legacyReviewRequired: row.legacy_review_required,
  };
}

function restoreSnapshotFromRow(
  row: Readonly<RestoreSnapshotRow>,
): Omit<RequestSnapshot, "version"> | null {
  const closureReason = row.closureReason === null ? null : parseClosureReason(row.closureReason);
  if (row.closureReason !== null && closureReason === null) return null;
  return {
    state: row.state,
    callAgainAt: row.callAgainAt,
    bookingConfirmedAt: row.bookingConfirmedAt,
    appointmentAt: row.appointmentAt ?? null,
    closedAt: row.closedAt,
    closureReason,
    legacyReviewRequired: row.legacyReviewRequired,
  };
}

/* The one area whose fallback key is derived from the service-role key, not that key itself. */
const REQUEST_SIGNING = { label: "request-command", derivesKey: true } as const;

/** Signs the staff's choice; the note goes in as a signature of its own, never as text. */
function fingerprintOf(input: Readonly<ExecuteInput>, note: string | null): string | null {
  const noteHmac = note === null ? null : signText(REQUEST_SIGNING, note);
  if (note !== null && noteHmac === null) return null;
  return signCommand(REQUEST_SIGNING, {
    requestId: input.requestId,
    command: input.command,
    noteHmac,
  });
}

/**
 * Carries out one staff command on a request. The decision is made here, against the version staff
 * saw, and the database refuses it if that version has moved on. A key sent twice answers with the
 * first result.
 */
export async function executeRequestCommand(
  actor: Actor,
  input: Readonly<ExecuteInput>,
  now = new Date(),
  db: ServiceClient = serviceClient(),
): Promise<CommandOutcome> {
  const trimmed = input.note?.trim();
  const note = trimmed !== undefined && trimmed !== "" ? trimmed : null;
  if (note !== null && (note.length > 2000 || note !== input.note))
    return { ok: false, code: "invalid_command" };
  const fingerprint = fingerprintOf(input, note);
  if (fingerprint === null) return { ok: false, code: "unavailable" };
  const receipt = await db
    .from("request_command_receipts")
    .select("fingerprint,result")
    .eq("request_id", input.requestId)
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (receipt.error) return { ok: false, code: "unavailable" };
  if (receipt.data !== null) {
    const parsedReceipt = receiptRowSchema.safeParse(receipt.data);
    if (!parsedReceipt.success) return { ok: false, code: "unavailable" };
    if (parsedReceipt.data.fingerprint !== fingerprint)
      return { ok: false, code: "idempotency_conflict" };
    const replayed = commandOutcomeSchema.safeParse(parsedReceipt.data.result);
    return replayed.success
      ? (commandOutcomeFromRow(replayed.data) ?? { ok: false, code: "unavailable" })
      : { ok: false, code: "unavailable" };
  }
  const { data: row, error } = await db
    .from("requests")
    .select(
      "status,version,follow_up_at,record_handoff_at,appointment_at,closed_at,closure_reason,legacy_review_required",
    )
    .eq("id", input.requestId)
    .maybeSingle();
  if (error) return { ok: false, code: "unavailable" };
  if (row === null) return { ok: false, code: "not_found" };
  const parsedRow = requestCommandRowSchema.safeParse(row);
  const current = parsedRow.success ? requestSnapshotFromRow(parsedRow.data) : null;
  if (current === null) return { ok: false, code: "unavailable" };
  if (current.version !== input.expectedVersion)
    return {
      ok: false,
      code: "stale_version",
      current: { state: current.state, version: current.version },
    };
  // The fingerprint records the staff's choice. A retry after midnight must
  // Replay the original save before "Tomorrow morning" resolves to a new day.
  let command = resolveRequestCommand(input.command, now);
  if (command === null) return { ok: false, code: "invalid_command" };
  if (command.kind === "undo_latest_transition") {
    const transition = await db
      .from("request_transitions")
      .select("prior_snapshot")
      .eq("id", input.transitionId ?? "")
      .eq("request_id", input.requestId)
      .maybeSingle();
    const transitionRow = z.object({ prior_snapshot: z.unknown() }).safeParse(transition.data);
    if (transition.error || !transitionRow.success) return { ok: false, code: "undo_unavailable" };
    const parsedRestore = restoreSnapshotSchema.safeParse(transitionRow.data.prior_snapshot);
    const restore = parsedRestore.success ? restoreSnapshotFromRow(parsedRestore.data) : null;
    if (restore === null) return { ok: false, code: "undo_unavailable" };
    command = { kind: "undo_latest_transition", restore };
  }
  const decision = decide(current, command, now);
  if (!decision.accepted) return { ok: false, code: decision.code };
  const decisionPayload = {
    command: command.kind,
    state: decision.next.state,
    callAgainAt: decision.next.callAgainAt,
    bookingConfirmedAt: decision.next.bookingConfirmedAt,
    appointmentAt: decision.next.appointmentAt,
    closedAt: decision.next.closedAt,
    closureReason: decision.next.closureReason,
    legacyReviewRequired: decision.next.legacyReviewRequired,
    reasonCode: decision.facts[0]?.code ?? null,
    occurredAt: now.toISOString(),
  };
  const executed = await call(
    "portal_execute_request_command",
    {
      p_actor_email: actor.email,
      p_request_id: input.requestId,
      p_expected_version: input.expectedVersion,
      p_idempotency_key: input.idempotencyKey,
      p_fingerprint: fingerprint,
      p_decision: decisionPayload,
      p_note: note,
      p_transition_id: input.transitionId ?? null,
    },
    commandOutcomeSchema,
    db,
  );
  return commandOutcomeFromRow(executed) ?? { ok: false, code: "unavailable" };
}

/** Adds a note to a request. False when the database did not confirm it was saved. */
export async function addNote(
  actor: Actor,
  input: Readonly<{ requestId: string; note: string }>,
  db?: ServiceClient,
): Promise<boolean> {
  const saved = await attempt(
    "portal_add_request_note",
    {
      p_actor_email: actor.email,
      p_request_id: input.requestId,
      p_note: input.note,
      p_note_length: input.note.length,
    },
    z.unknown(),
    db,
  );
  return saved.ok;
}
