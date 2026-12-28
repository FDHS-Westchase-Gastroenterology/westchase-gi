import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { fromAppointment, withoutRequest } from "@/domains/scheduling/server/records/visit-record";
import { answerCommand } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import {
  codeable,
  extCode,
  extensionsOf,
  extGroup,
  extInstant,
  extString,
  recordCode,
  refTo,
} from "@/platform/medplum/fhir";
import type { Basic } from "@/platform/medplum/fhir";
import { extensionUrl, RECORD, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

import { readRequest, saveRequest } from "./commands";
import { DISPOSED_REQUEST } from "./request-task";
import type { StoredRequest } from "./request-task";

/* Legal holds and early disposal, which only the records custodian's tool can carry out: the
   portal and its jobs hold no credentials for either. Both go through the practice revision, so a
   hold and a disposal of the same request can never both succeed.

   A disposal is a decision about what the practice keeps in use. It empties the request and
   everything that hangs on it and leaves proof that it was authorized. Earlier versions and
   backups are a matter for the server's custodian, and no identity of this app can reach them. */

export type RetentionResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly code:
        | "forbidden"
        | "held"
        | "invalid_command"
        | "not_found"
        | "pending"
        | "unavailable";
    };

const resultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), changed: z.boolean() }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["forbidden", "held", "invalid_command", "not_found", "pending", "unavailable"]),
  }),
]);

const failed = (code: Extract<RetentionResult, { ok: false }>["code"]) =>
  ({ ok: false, code }) as const;
const UNCHANGED = { ok: true, changed: false } as const;
const CHANGED = { ok: true, changed: true } as const;

/** One command of the custodian, given by an administrator who is named in the record. */
const custodianCommand = async (
  administratorId: string,
  key: string,
  command: ReturnType<CommandIntent["fields"]>["command"],
  decide: (state: CommandState) => Promise<Decision<RetentionResult>>,
): Promise<RetentionResult> =>
  answerCommand<RetentionResult>(
    {
      identity: "records-custodian",
      family: "retention",
      actor: { kind: "staff", id: administratorId },
      key,
      intent: {
        signing: { label: "retention-command" },
        fields: () => ({ actorId: administratorId, command }),
      },
      reply: resultSchema,
      allow: (member) => member?.role === "admin",
      refusals: { forbidden: failed("forbidden"), conflict: failed("invalid_command") },
      decide,
    },
    { pending: failed("pending"), unavailable: failed("unavailable") },
  );

/** One side of a hold: who placed or released it, when and why. */
const holdStep = (name: "hold-placed" | "hold-released", by: Author, at: string, reason: string) =>
  extGroup(name, [
    ...extInstant("at", at),
    { url: extensionUrl("by"), valueReference: authorRef(by) },
    ...extString("reason", reason),
  ]);

/** The record of why a request is kept: who asked for it, when and for what reason. */
export const toHold = (
  requestId: string,
  { by, at, reason }: { readonly by: Author; readonly at: string; readonly reason: string },
): Basic => ({
  resourceType: "Basic",
  code: recordCode(RECORD.hold),
  subject: refTo("Task", requestId),
  ...("id" in by ? { author: refTo("Practitioner", by.id) } : {}),
  extension: [holdStep("hold-placed", by, at, reason)],
});

/** The holds a request ever had, as records that say why. */
const readHolds = async (reader: FhirReader, requestId: string) =>
  (
    await reader.all("Basic", {
      code: token(SYSTEM.record, RECORD.hold),
      subject: `Task/${requestId}`,
    })
  ).matches;

const holdSchema = z.strictObject({
  requestId: z.uuid(),
  held: z.boolean(),
  reason: z.string().trim().min(1).max(200),
});

/** Places or releases a legal hold. While it stands, nothing may dispose of the request. */
export async function setLegalHold(
  administratorId: string,
  input: z.input<typeof holdSchema>,
): Promise<RetentionResult> {
  const parsed = holdSchema.safeParse(input);
  if (!parsed.success) return failed("invalid_command");
  const { requestId, held, reason } = parsed.data;
  const command = { kind: "set_legal_hold", requestId, held };
  return custodianCommand(administratorId, randomUUID(), command, async ({ reader, tx, now }) => {
    const request = await readRequest(reader, requestId);
    if (request === null) return { refuse: failed("not_found") };
    if ((request.heldAt !== null) === held) return { refuse: UNCHANGED };
    const at = now.toISOString();
    const by = { id: administratorId };
    saveRequest(tx, request, { ...request, heldAt: held ? at : null });
    if (held) {
      tx.create({ ...toHold(requestId, { by, at, reason }), id: undefined });
    } else {
      const released = holdStep("hold-released", by, at, reason);
      for (const hold of await readHolds(reader, requestId)) {
        if (extensionsOf(hold, "hold-released").length === 0) {
          tx.update(hold, { ...hold, extension: [...(hold.extension ?? []), released] });
        }
      }
    }
    return {
      answer: CHANGED,
      audit: {
        action: held ? "request.legal_hold_place" : "request.legal_hold_release",
        effect: "U",
        about: [`Task/${requestId}`],
        // The reason may say something about the patient, so it stays with the hold.
        details: { held },
      },
    };
  });
}

/** Takes everything about the patient out of a request and of what was stored with it. */
async function empty(
  { reader, tx }: Pick<CommandState, "reader" | "tx">,
  request: StoredRequest,
): Promise<readonly string[]> {
  const about = { "based-on": `Task/${request.id}` };
  const [people, answers, notices, visits] = await Promise.all([
    reader.many("Person", [request.requesterId]),
    reader.many("QuestionnaireResponse", [request.answersId]),
    reader.all("Communication", about),
    reader.all("Appointment", { "supporting-info": `Task/${request.id}` }),
  ]);
  const { task } = request;
  tx.update(task, {
    resourceType: "Task",
    status: "completed",
    intent: "order",
    code: codeable(SYSTEM.task, DISPOSED_REQUEST),
  });
  for (const person of people) tx.update(person, { resourceType: "Person", active: false });
  for (const answer of answers) {
    tx.update(answer, { resourceType: "QuestionnaireResponse", status: "stopped" });
  }
  // One that was not sent yet never will be.
  for (const notice of notices.matches) {
    tx.update(notice, { resourceType: "Communication", status: "stopped" });
  }
  for (const visit of visits.matches) tx.update(visit, withoutRequest(fromAppointment(visit)));
  return [...people, ...answers, ...notices.matches].map(
    ({ resourceType, id }) => `${resourceType}/${id}`,
  );
}

const disposalSchema = z.strictObject({
  requestId: z.uuid(),
  /** Where the privacy or records custodian's authorization is filed. Never anything about the
   * patient, which its form rules out. */
  authorization: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/u),
});

/**
 * Disposes of one request before its time, on the custodian's written authorization. Registered
 * patients, visits, clinical and billing records stay as they are.
 */
export async function disposeRequest(
  administratorId: string,
  input: z.input<typeof disposalSchema>,
): Promise<RetentionResult> {
  const parsed = disposalSchema.safeParse(input);
  if (!parsed.success) return failed("invalid_command");
  const { requestId, authorization } = parsed.data;
  const command = { kind: "dispose_request", requestId, authorization };
  // The same authorization for the same request is the same disposal, however often it is asked.
  const key = `${requestId}:${authorization}`;
  return custodianCommand(administratorId, key, command, async (state) => {
    const { reader, tx, now } = state;
    const request = await readRequest(reader, requestId);
    if (request === null) return { refuse: failed("not_found") };
    if (request.heldAt !== null) return { refuse: failed("held") };
    const { closureDisposition: disposition } = request.work;
    const emptied = await empty(state, request);
    tx.create({
      resourceType: "Basic",
      code: recordCode(RECORD.disposition),
      subject: refTo("Task", requestId),
      author: refTo("Practitioner", administratorId),
      extension: [
        ...extString("authorization-reference", authorization),
        ...extInstant("disposed-at", now.toISOString()),
        ...extCode("closure-disposition", disposition),
        ...emptied.map((reference) => ({
          url: extensionUrl("disposed-record"),
          valueReference: { reference },
        })),
      ],
    });
    return {
      answer: CHANGED,
      audit: {
        action: "request.authorized_delete",
        effect: "D",
        about: [`Task/${requestId}`],
        details: { authorization_ref: authorization, disposition },
      },
    };
  });
}
