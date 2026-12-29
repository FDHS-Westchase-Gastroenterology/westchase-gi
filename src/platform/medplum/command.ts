import "server-only";

import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

import type { z } from "zod";

import { jsonSchema } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { readMember } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import { operationLedger } from "@/platform/store/operations";
import type { OperationLedger } from "@/platform/store/operations";

import { connectAs } from "./clients";
import type { Connect, Identity } from "./clients";
import { intentOf, matchesSignature, signIntent } from "./command-signature";
import type { CommandIntent, CommandSignature } from "./command-signature";
import type { MedplumConnection } from "./connection";
import { isOutage, logFailure, MedplumFailure } from "./failure";
import { codeable, extString, otherExtensions, refTo, withExtensions } from "./fhir";
import type { AuditEventEntity, Basic, Stored } from "./fhir";
import { extensionUrl, IDENTIFIER, SYSTEM } from "./names";
import { answerOf, fromReceipt, receiptName, recordedAnswer, toReceipt } from "./receipt";
import type { Receipt } from "./receipt";
import { assertWritable, readRevision } from "./revision";
import { FhirReader, token } from "./search";
import { Transaction, TransactionTooLarge } from "./transaction";
import type { Committed, Draft } from "./transaction";

/* The one way this app changes clinical data (docs/medplum-port-map.md, section 6.1).

   A command reads the practice revision, then everything it decides from, and commits its changes,
   its receipt and its audit event together, on condition that the revision has not moved. Two
   commands that saw the same state cannot both commit. The loser starts again from what the winner
   left, where it finds either its own receipt or a reason to refuse. */

/** Who gives a command. A service has no staff record and may run only what expects one. */
export type CommandActor =
  | { readonly kind: "service"; readonly name: string }
  | { readonly kind: "staff"; readonly id: string };

export interface AuditDraft {
  /** The action's stable name, such as `appointment.book`. */
  readonly action: string;
  /** The action this one took back, so that whoever looks for that finds its Undo too. */
  readonly undid?: string;
  /** C, U or D for a record created, changed or removed; E for anything else. */
  readonly effect: "C" | "D" | "E" | "U";
  /** The records the action was about, the main one first. */
  readonly about: readonly string[];
  /** Facts for the activity log: codes, counts, times and ids. Never a name, a contact detail or
   * anything a patient or a colleague wrote. */
  readonly details?: JsonObject;
  /** The person whose record this is about, for a reader who asks who saw or changed it. */
  readonly patientId?: string | null;
}

export interface CommandState {
  readonly reader: FhirReader;
  readonly tx: Transaction;
  readonly now: Date;
  /** The staff member as they are now, not as their session remembers them; null for a service. */
  readonly member: Member | null;
}

export type Decision<Answer> =
  | { readonly refuse: Answer }
  | {
      readonly answer: Answer;
      readonly audit: AuditDraft;
      readonly facts?: Json;
      readonly undoes?: string;
    };

export interface Command<Answer> {
  /** Who writes, and who reads too unless `reads` names another. */
  readonly identity: Identity;
  /** Who reads what the command decides from, for a writer that may not read. */
  readonly reads?: Identity;
  /** The area a retry key belongs to. */
  readonly family: string;
  readonly actor: CommandActor;
  readonly key: string;
  readonly intent: CommandIntent;
  /** What the command answers; a recorded answer is read back through it. */
  readonly reply: z.ZodType<Answer>;
  /** Who may give it. A service command expects no member. */
  readonly allow: (member: Member | null) => boolean;
  readonly refusals: {
    readonly forbidden: NoInfer<Answer>;
    /** The key was used before for something else. */
    readonly conflict: NoInfer<Answer>;
  };
  /** Why an earlier answer may no longer be repeated to this person, for a command that needs more
   * than `allow` asks; null when it may. */
  readonly recheck?: (
    state: Pick<CommandState, "member" | "reader">,
  ) => Promise<NoInfer<Answer> | null>;
  readonly decide: (state: CommandState) => Promise<Decision<NoInfer<Answer>>>;
}

interface CommandServices {
  readonly connect?: Connect;
  readonly operations?: OperationLedger;
  readonly now?: () => Date;
}

/**
 * The command may or may not have been carried out. Its handle can be looked up, and sending the
 * same command with the same key again is always safe: it answers with the first result if there
 * was one.
 */
export class CommandPending extends Error {
  override readonly name = "CommandPending";
  readonly handle: string;

  constructor(handle: string) {
    super("A command has no confirmed outcome yet");
    this.handle = handle;
  }
}

const ATTEMPTS = 8;
/** How long a person waits before they are told it is still being checked. */
const PATIENCE_MS = 25_000;
const BACKOFF_MS = 40;
/**
 * How long after it was sent a command may still be decided and saved. One whose server stood
 * still for longer gives up instead, so that a handle older than this, together with a newer
 * practice revision, proves that nothing of the command can still arrive.
 */
export const COMMIT_WINDOW_MS = 60_000;

const actorName = (actor: CommandActor) => (actor.kind === "staff" ? actor.id : actor.name);

async function findReceipt(reader: FhirReader, handle: string): Promise<Receipt | null> {
  const found = await reader.only("Basic", { identifier: token(IDENTIFIER.receipt, handle) });
  return found === null ? null : fromReceipt(found);
}

/** The proof a staff member's own earlier command left, for one that has to carry on from it. */
export const readPrior = async (
  reader: FhirReader,
  {
    family,
    actorId,
    key,
  }: { readonly family: string; readonly actorId: string; readonly key: string },
): Promise<Receipt | null> => findReceipt(reader, receiptName({ family, actor: actorId, key }));

/** The proof a change left, for whoever undoes it. */
export async function readChange(reader: FhirReader, changeId: string): Promise<Receipt | null> {
  const found = await reader.only("Basic", { identifier: token(IDENTIFIER.change, changeId) });
  return found === null ? null : fromReceipt(found);
}

/** The event a change leaves for the activity log and for whoever asks who did what. */
export const toAuditEvent = ({
  audit,
  actor,
  identity,
  receipt,
  at,
}: {
  readonly audit: AuditDraft;
  readonly actor: CommandActor;
  readonly identity: string;
  /** The receipt of the command; null for what was done before commands left any here. */
  readonly receipt: string | null;
  readonly at: string;
}): Draft<"AuditEvent"> => ({
  resourceType: "AuditEvent",
  type: { system: SYSTEM.audit, code: "business" },
  // What was done comes first; the log reads it from there.
  subtype: [audit.action, ...(audit.undid === undefined ? [] : [audit.undid])].map((code) => ({
    system: SYSTEM.action,
    code,
  })),
  action: audit.effect,
  recorded: at,
  outcome: "0",
  agent: [
    actor.kind === "staff"
      ? { who: refTo("Practitioner", actor.id), requestor: true }
      : { who: { identifier: { system: SYSTEM.executor, value: actor.name } }, requestor: true },
    { who: { identifier: { system: SYSTEM.executor, value: identity } }, requestor: false },
  ],
  source: { observer: { identifier: { system: SYSTEM.executor, value: "portal" } } },
  entity: [
    ...audit.about.map((reference): AuditEventEntity => ({ what: { reference } })),
    ...(receipt === null
      ? []
      : [{ what: { reference: receipt }, role: codeable(SYSTEM.audit, "receipt").coding?.[0] }]),
    ...(audit.patientId === undefined || audit.patientId === null
      ? []
      : [
          {
            what: refTo("Patient", audit.patientId),
            role: codeable(SYSTEM.audit, "patient").coding?.[0],
          },
        ]),
  ],
  ...withExtensions(
    audit.details === undefined ? [] : extString("details", JSON.stringify(audit.details)),
  ),
});

interface Attempt<Answer> {
  readonly command: Command<Answer>;
  readonly connection: MedplumConnection;
  readonly reader: FhirReader;
  readonly signature: CommandSignature;
  readonly handle: string;
  readonly now: Date;
  /** When this command has to be on its way, in ms. */
  readonly commitBy: number;
}

type Outcome<Answer> =
  | { readonly kind: "answered"; readonly answer: Answer }
  | { readonly kind: "refused"; readonly answer: Answer; readonly revision: Stored<Basic> };

/** Decides under a revision. Reads that another commit split can look broken; those are done again. */
async function decided<Answer>(
  command: Command<Answer>,
  state: CommandState,
  revision: Stored<Basic>,
): Promise<Decision<Answer>> {
  try {
    return await command.decide(state);
  } catch (error) {
    if (!(error instanceof MedplumFailure) || error.kind !== "integrity") throw error;
    const now = await readRevision(state.reader);
    if (now.meta.versionId === revision.meta.versionId) throw error;
    throw new MedplumFailure("precondition");
  }
}

/** One pass of the protocol: read under the revision, decide, and commit or refuse. */
async function attempt<Answer>({
  command,
  connection,
  reader,
  signature,
  handle,
  now,
  commitBy,
}: Attempt<Answer>): Promise<Outcome<Answer>> {
  const { actor, identity, intent, refusals, reply } = command;
  const revision = await readRevision(reader);
  const member = actor.kind === "staff" ? await readMember(reader, actor.id) : null;
  // A person who lost their access cannot even have an earlier answer repeated to them.
  if ((actor.kind === "staff" && member?.active !== true) || !command.allow(member)) {
    return { kind: "refused", answer: refusals.forbidden, revision };
  }

  const prior = await findReceipt(reader, handle);
  if (prior !== null) {
    if (!matchesSignature(intent, prior.signature)) {
      return { kind: "answered", answer: refusals.conflict };
    }
    const lost = await command.recheck?.({ reader, member });
    if (lost !== undefined && lost !== null) return { kind: "refused", answer: lost, revision };
    return { kind: "answered", answer: reply.parse(recordedAnswer(prior)) };
  }

  assertWritable(revision);
  const tx = new Transaction();
  const decision = await decided(command, { reader, tx, now, member }, revision);
  if ("refuse" in decision) {
    return { kind: "refused", answer: reply.parse(decision.refuse), revision };
  }

  const at = now.toISOString();
  const answer = jsonSchema.parse(decision.answer);
  const receipt = tx.create(
    toReceipt({
      scope: { family: command.family, actor: actorName(actor), key: command.key },
      author: actor.kind === "staff" ? actor.id : null,
      signature,
      action: decision.audit.action,
      changeId: tx.changeId,
      answer,
      owns: (reference) => tx.owns(reference),
      effects: tx.effects(),
      ...(decision.facts === undefined ? {} : { facts: decision.facts }),
      undoes: decision.undoes ?? null,
      at,
    }),
  );
  tx.create(toAuditEvent({ audit: decision.audit, actor, identity, receipt, at }));
  tx.update(revision, {
    ...revision,
    extension: [
      { url: extensionUrl("nonce"), valueString: randomUUID() },
      ...otherExtensions(revision, ["nonce"]),
    ],
  });

  // Checked after the revision was read: whoever replaces that revision later stops this commit.
  if (Date.now() > commitBy) throw new MedplumFailure("unavailable");
  const committed: Committed = await tx.commit(connection);
  return { kind: "answered", answer: reply.parse(answerOf(answer, committed)) };
}

/**
 * Carries a command out once, however often it is sent.
 *
 * Throws `CommandPending` when the outcome could not be proven in time, and `MedplumFailure` when
 * nothing was changed because the store could not be read.
 */
export async function runCommand<Answer>(
  command: Command<Answer>,
  {
    connect = connectAs,
    operations = operationLedger(),
    now = () => new Date(),
  }: CommandServices = {},
): Promise<Answer> {
  const signature = signIntent(command.intent);
  if (signature === null) throw new MedplumFailure("unavailable");

  const { actor, family, key } = command;
  const handle = receiptName({ family, actor: actorName(actor), key });
  const connection = await connect(command.identity);
  const reader = new FhirReader(
    command.reads === undefined ? connection : await connect(command.reads),
  );
  const sentAt = Date.now();
  await operations.begin({ handle, family, member: actorName(actor) });

  const deadline = Date.now() + PATIENCE_MS;
  const commitBy = sentAt + COMMIT_WINDOW_MS;
  /** Whether some attempt may have been committed without our hearing of it. */
  let doubt = false;
  for (let turn = 1; ; turn += 1) {
    const last = turn === ATTEMPTS || Date.now() > deadline;
    try {
      // An attempt runs only after the one before it is known to have lost or gone quiet.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const outcome = await attempt({
        command,
        connection,
        reader,
        signature,
        handle,
        now: now(),
        commitBy,
      });
      /* A refusal counts only if nothing was committed while it was being decided: the reads may
         otherwise have mixed two states, or missed this command's own late success. */
      const settled =
        outcome.kind === "answered" ||
        (await readRevision(reader)).meta.versionId === outcome.revision.meta.versionId;
      if (settled) {
        await forget(operations, handle);
        return outcome.answer;
      }
      if (last) throw new MedplumFailure("unavailable");
    } catch (error) {
      const failure = error instanceof MedplumFailure ? error : null;
      if (failure?.kind === "ambiguous") doubt = true;
      const again =
        failure?.kind === "ambiguous" ||
        failure?.kind === "precondition" ||
        (failure?.kind === "unavailable" && doubt);
      if (!again || last) {
        logFailure(`${family} command`, error);
        if (doubt) {
          await operations.leaveUnresolved(handle).catch(() => undefined);
          throw new CommandPending(handle);
        }
        await forget(operations, handle);
        throw failure?.kind === "precondition" ? new MedplumFailure("unavailable") : error;
      }
    }
    await wait(BACKOFF_MS * turn * (0.5 + Math.random()));
  }
}

/** What a screen is told when a command has no answer of its own. */
interface Trouble<Answer> {
  /** It may have been saved. Sending it again with its key finds out. */
  readonly pending: Answer;
  /** Nothing was saved. */
  readonly unavailable: Answer;
}

/** Carries out a command and says in its own words when the outcome is open or nothing was done. */
export async function answerCommand<Answer>(
  command: Command<Answer>,
  trouble: Trouble<NoInfer<Answer>>,
  services?: CommandServices,
): Promise<Answer> {
  try {
    return await runCommand(command, services);
  } catch (error) {
    if (error instanceof CommandPending) return trouble.pending;
    if (error instanceof MedplumFailure || isOutage(error)) return trouble.unavailable;
    if (error instanceof TransactionTooLarge) return trouble.unavailable;
    throw error;
  }
}

/** What a command answers when it did nothing: why, and the version of a record that moved on. */
export function failed<const Code extends string>(
  code: Code,
): { readonly ok: false; readonly code: Code };
export function failed<const Code extends string>(
  code: Code,
  currentVersion: number,
): { readonly ok: false; readonly code: Code; readonly currentVersion: string };
export function failed<const Code extends string>(code: Code, currentVersion?: number) {
  return {
    ok: false as const,
    code,
    ...(currentVersion === undefined ? {} : { currentVersion: String(currentVersion) }),
  };
}

/** Decides that nothing changes. */
export function refuse<const Code extends string>(
  code: Code,
): { readonly refuse: { readonly ok: false; readonly code: Code } };
export function refuse<const Code extends string>(
  code: Code,
  currentVersion: number,
): {
  readonly refuse: {
    readonly ok: false;
    readonly code: Code;
    readonly currentVersion: string;
  };
};
export function refuse<const Code extends string>(code: Code, currentVersion?: number) {
  return { refuse: currentVersion === undefined ? failed(code) : failed(code, currentVersion) };
}

type FailureCode<Answer> = Extract<Answer, { readonly ok: false; readonly code: string }>["code"];
/** A failure code whose bare `{ ok: false, code }` answer is valid on its own. */
type SimpleFailureCode<Answer, Code extends string = FailureCode<Answer>> = Code extends string
  ? { readonly ok: false; readonly code: Code } extends Answer
    ? Code
    : never
  : never;

/** A command that says why it did nothing with a code; its refusals name only that. */
interface CodedCommand<Answer, Code extends string> extends Omit<Command<Answer>, "refusals"> {
  readonly refusals: Readonly<Record<keyof Command<Answer>["refusals"], Code>>;
}

/** Carries out a command that answers with a code when it does nothing. */
export async function answerWithCode<Answer>(
  { refusals, ...command }: CodedCommand<Answer, NoInfer<SimpleFailureCode<Answer>>>,
  services?: CommandServices,
): Promise<
  Answer | { readonly ok: false; readonly code: SimpleFailureCode<Answer> | keyof Trouble<Answer> }
> {
  return answerCommand<
    | Answer
    | { readonly ok: false; readonly code: SimpleFailureCode<Answer> | keyof Trouble<Answer> }
  >(
    {
      ...command,
      refusals: { forbidden: failed(refusals.forbidden), conflict: failed(refusals.conflict) },
    },
    { pending: failed("pending"), unavailable: failed("unavailable") },
    services,
  );
}

/** A server-keyed guarded command: fresh UUID key, derived intent, and default unavailable reply. */
export interface GuardedCommand<Answer> {
  readonly identity: Identity;
  readonly reads?: Identity;
  readonly family: string;
  readonly actor: CommandActor;
  readonly label: `${string}-command`;
  readonly action?: string;
  readonly input: JsonObject;
  /** Overrides the actor id inside the signed intent when a service acts on a staff subject. */
  readonly intentSubject?: string;
  readonly reply: z.ZodType<Answer>;
  readonly allow: (member: Member | null) => boolean;
  readonly unavailable: NoInfer<Answer>;
  readonly forbidden?: NoInfer<Answer>;
  readonly pending?: NoInfer<Answer>;
  readonly decide: (state: CommandState) => Promise<Decision<NoInfer<Answer>>>;
}

/** Runs a server-keyed guarded command with atomic revision guard, receipt, and audit event. */
export async function commitGuarded<Answer>(
  {
    label,
    action,
    input,
    intentSubject,
    unavailable,
    forbidden = unavailable,
    pending = unavailable,
    ...rest
  }: GuardedCommand<Answer>,
  services?: CommandServices,
): Promise<Answer> {
  const subjectId =
    intentSubject ?? (rest.actor.kind === "staff" ? rest.actor.id : rest.actor.name);
  return answerCommand(
    {
      ...rest,
      key: randomUUID(),
      intent: intentOf({ label }, { id: subjectId }, input, action),
      refusals: { forbidden, conflict: unavailable },
    },
    { pending, unavailable },
    services,
  );
}

/** The outcome is proven, so a handle that cannot be removed only expires later. */
async function forget(operations: OperationLedger, handle: string): Promise<void> {
  await operations.settle(handle).catch(() => {
    console.error("[store] a settled operation handle was not removed");
  });
}
