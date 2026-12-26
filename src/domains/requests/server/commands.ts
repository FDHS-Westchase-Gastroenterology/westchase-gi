import "server-only";

import { z } from "zod";

import type {
  RequestCommand,
  RequestCommandInput,
  RequestCommandOutcome,
} from "@/domains/requests/contract/command";
import {
  COMMAND_REJECTIONS,
  CONTACT_COMPLETION_REASON,
} from "@/domains/requests/contract/workflow";
import { attempt, call } from "@/platform/database/call";
import { signCommand, signText } from "@/platform/database/command-signature";
import type { ServiceClient } from "@/platform/database/service-client";
import type { JsonObject } from "@/platform/json";
import type { Actor } from "@/platform/session/auth";
import { resolveFollowUpAt } from "@/platform/time/business-time";

const outcomeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), callAgainAt: z.string().nullable() }),
  z.object({ ok: z.literal(false), code: z.enum(COMMAND_REJECTIONS) }),
]);

/* The one area whose fallback key is derived from the service-role key, not that key itself. */
const REQUEST_SIGNING = { label: "request-command", derivesKey: true } as const;

/* What a request holds beyond its state. Every command clears all of it but what it sets. */
const CLEARED = {
  callAgainAt: null,
  bookingConfirmedAt: null,
  appointmentAt: null,
  closedAt: null,
  closureReason: null,
  legacyReviewRequired: false,
  reasonCode: null,
} as const;

/**
 * What a command leaves the request holding, which Postgres checks against the row before it
 * writes. A day that can no longer be chosen resolves to null and is refused there, after the
 * saved receipt: a retry that arrives once its day has passed still answers with its first result.
 */
function decisionOf(command: RequestCommand, now: Date): JsonObject {
  const occurredAt = now.toISOString();
  const decision = { ...CLEARED, command: command.kind, occurredAt };
  switch (command.kind) {
    case "record_contact_attempt":
      return {
        ...decision,
        state: "contacted",
        callAgainAt: resolveFollowUpAt(command.callAgain, now),
        reasonCode: command.outcome,
      };
    case "record_contact_and_close":
      return {
        ...decision,
        state: "closed",
        closedAt: occurredAt,
        closureReason: CONTACT_COMPLETION_REASON,
        reasonCode: command.outcome,
      };
    case "close_request":
    default:
      return {
        ...decision,
        state: "closed",
        closedAt: occurredAt,
        closureReason: command.reason,
        reasonCode: command.reason,
      };
  }
}

/**
 * Carries out one staff command on a request. Postgres decides it under the row lock: a key sent
 * twice answers with the first result, and a version staff did not see, or a request the command
 * does not fit, is refused with nothing written.
 */
export async function executeRequestCommand(
  actor: Actor,
  { requestId, expectedVersion, idempotencyKey, command, note }: RequestCommandInput,
  now = new Date(),
  db?: ServiceClient,
): Promise<RequestCommandOutcome> {
  // The note is signed on its own, so its text never reaches the signed intent.
  const noteHmac = note === undefined ? null : signText(REQUEST_SIGNING, note);
  const fingerprint = signCommand(REQUEST_SIGNING, { requestId, command, noteHmac });
  if (fingerprint === null) return { ok: false, code: "unavailable" };
  return call(
    "portal_execute_request_command",
    {
      p_actor_email: actor.email,
      p_request_id: requestId,
      p_expected_version: expectedVersion,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_decision: decisionOf(command, now),
      p_note: note ?? null,
      p_transition_id: null,
    },
    outcomeSchema,
    db,
  );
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
