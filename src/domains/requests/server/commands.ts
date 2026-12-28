import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import type {
  RequestCommand,
  RequestCommandInput,
  RequestCommandOutcome,
} from "@/domains/requests/contract/command";
import { COMMAND_REJECTIONS } from "@/domains/requests/contract/workflow";
import { answerCommand } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import type { FhirReader } from "@/platform/medplum/search";
import type { Transaction } from "@/platform/medplum/transaction";
import type { Actor } from "@/platform/session/auth";
import { resolveFollowUpAt } from "@/platform/time/business-time";

import { fromTask, isRequest, toTask, withDecision, withNote } from "./request-task";
import type { RequestRecord, StoredRequest } from "./request-task";
import { workAfter } from "./workflow-rules";
import type { RequestChange } from "./workflow-rules";

/* The one area whose fallback key is derived from the old service key, not that key itself. */
const REQUEST_SIGNING = { label: "request-command", derivesKey: true } as const;

/** What a request command promises to be. The note is signed on its own, so its text never
 * reaches the signed intent. */
export const requestIntent = ({
  requestId,
  command,
  note,
}: Pick<RequestCommandInput, "command" | "note" | "requestId">): CommandIntent => ({
  signing: REQUEST_SIGNING,
  fields: (sign) => ({
    requestId,
    command,
    noteHmac: note === undefined ? null : sign(note),
  }),
});

/** One request as it is now, or null when there is none with this id. */
export async function readRequest(
  reader: FhirReader,
  requestId: string,
): Promise<StoredRequest | null> {
  const task = await reader.read("Task", requestId);
  return task === null || !isRequest(task) ? null : fromTask(task);
}

export const saveRequest = (tx: Transaction, current: StoredRequest, next: RequestRecord) =>
  tx.update(current.task, toTask(next, current.task));

/**
 * What a command would do. A day that can no longer be chosen resolves to null and is refused,
 * after the saved receipt: a retry that arrives once its day has passed still answers with its
 * first result.
 */
function changeOf(command: RequestCommand, now: Date): RequestChange {
  switch (command.kind) {
    case "record_contact_attempt":
      return {
        command: command.kind,
        outcome: command.outcome,
        callAgainAt: resolveFollowUpAt(command.callAgain, now),
      };
    case "record_contact_and_close":
      return { command: command.kind, outcome: command.outcome };
    case "close_request":
    default:
      return { command: command.kind, reason: command.reason };
  }
}

const outcomeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), callAgainAt: z.string().nullable() }),
  z.object({ ok: z.literal(false), code: z.enum(COMMAND_REJECTIONS) }),
]);

const refuse = (code: (typeof COMMAND_REJECTIONS)[number]) => ({
  refuse: { ok: false as const, code },
});

/**
 * Carries out one staff command on a request. A key sent twice answers with the first result, and
 * a version staff did not see, or a request the command does not fit, is refused with nothing
 * written.
 */
export async function executeRequestCommand(
  actor: Actor,
  { requestId, expectedVersion, idempotencyKey, command, note }: RequestCommandInput,
  now?: Date,
): Promise<RequestCommandOutcome> {
  return answerCommand(
    {
      identity: "requests",
      family: "request",
      actor: { kind: "staff", id: actor.id },
      key: `${requestId}:${idempotencyKey}`,
      intent: requestIntent({ requestId, command, note }),
      reply: outcomeSchema,
      allow: (member) => member !== null,
      refusals: {
        forbidden: { ok: false, code: "unauthorized" },
        conflict: { ok: false, code: "idempotency_conflict" },
      },
      // What was once answered about a request goes with the request.
      recheck: async ({ reader }) =>
        (await readRequest(reader, requestId)) === null ? { ok: false, code: "not_found" } : null,
      decide: async ({ reader, tx, now: moment }) => {
        const request = await readRequest(reader, requestId);
        if (request === null) return refuse("not_found");
        if (String(request.version) !== expectedVersion) return refuse("stale_version");
        // A visit on the calendar holds this request where it is; the visit is what changes.
        if (request.appointmentId !== null) return refuse("illegal_transition");

        const at = moment.toISOString();
        const applied = workAfter(request, changeOf(command, moment), at);
        if ("refuse" in applied) return refuse("invalid_command");

        const by = { id: actor.id };
        const { work, reason } = applied;
        const decided = withDecision(request, { work, reason, command: command.kind, by, at });
        const next = note === undefined ? decided : withNote(decided, { text: note, by, at });
        saveRequest(tx, request, next);
        return {
          answer: { ok: true, callAgainAt: work.callAgainAt },
          audit: {
            action: "request.workflow_command",
            effect: "U",
            about: [`Task/${request.id}`],
            details: {
              command: command.kind,
              from: request.work.state,
              to: work.state,
              resulting_version: next.version,
            },
            patientId: request.patientId,
          },
        };
      },
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
    now === undefined ? {} : { now: () => now },
  );
}

const noteSchema = z.object({ ok: z.boolean() });

/** Adds a note to a request. False when the server did not confirm it was saved. */
export async function addNote(
  actor: Actor,
  input: Readonly<{ requestId: string; note: string; idempotencyKey?: string }>,
): Promise<boolean> {
  const { requestId, note } = input;
  const answer = await answerCommand(
    {
      identity: "requests",
      family: "request-note",
      actor: { kind: "staff", id: actor.id },
      key: `${requestId}:${input.idempotencyKey ?? randomUUID()}`,
      intent: {
        signing: { label: "request-note-command" },
        fields: (sign) => ({ requestId, command: { kind: "add_note" }, noteHmac: sign(note) }),
      },
      reply: noteSchema,
      allow: (member) => member !== null,
      refusals: { forbidden: { ok: false }, conflict: { ok: false } },
      decide: async ({ reader, tx, now }) => {
        const request = await readRequest(reader, requestId);
        if (request === null) return { refuse: { ok: false } };
        const at = now.toISOString();
        saveRequest(tx, request, withNote(request, { text: note, by: { id: actor.id }, at }));
        return {
          answer: { ok: true },
          audit: {
            action: "request.note",
            effect: "U",
            about: [`Task/${request.id}`],
            details: { length: note.length },
            patientId: request.patientId,
          },
        };
      },
    },
    { pending: { ok: false }, unavailable: { ok: false } },
  );
  return answer.ok;
}
