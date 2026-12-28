import "server-only";

import { createHash } from "node:crypto";

import { jsonSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

import type { CommandSignature } from "./command-signature";
import { MedplumFailure } from "./failure";
import {
  codeOf,
  extCode,
  extensionsOf,
  extensionOf,
  extGroup,
  extString,
  recordCode,
  refTo,
  stringIn,
} from "./fhir";
import type { Basic, Extension, Stored } from "./fhir";
import { extensionUrl, IDENTIFIER, PRACTICE, RECORD } from "./names";
import { setting } from "./settings";
import { isLocal } from "./transaction";
import type { Committed, Draft } from "./transaction";

/* The proof that a command was carried out: one append-only record, written in the same
   transaction, that names the command by a digest of its key and keeps the answer it gave.

   The answer names records whose ids and versions the server only decides while committing. Those
   places hold a mark, and the record they point at is a real reference beside the answer, which
   the server rewrites along with the rest of the bundle. */

/** Where a command came from: retry keys of different people or areas never meet. */
export interface CommandScope {
  readonly family: string;
  /** The staff member, or the word that stands for the public form or a job. */
  readonly actor: string;
  readonly key: string;
}

/** The scoped name of a command. It shows nothing of the key it was made from. */
export const receiptName = ({ family, actor, key }: CommandScope): string =>
  createHash("sha256")
    .update("wgi:command-receipt:v1")
    .update(["", setting("APP_ENV") ?? "local", PRACTICE, actor, family, key].join("\0"))
    .digest("hex");

/* A person cannot type this character into a field that is stored, so no text of theirs is ever
   taken for a version. */
const VERSION_PREFIX = "\u0000version:";
const ID_MARK = "$id";
const VERSION_MARK = "$version";

/** Stands in an answer for the version a record gets from this commit. */
export const versionOf = (reference: string) => `${VERSION_PREFIX}${reference}`;

const isLocalReference = (text: string) => /^[A-Z][A-Za-z]+\/[A-Za-z0-9.-]{1,64}$/u.test(text);

const isObject = (value: Json): value is Readonly<Record<string, Json>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Replaces the references in an answer with marks, and lists what they pointed at. `owns` tells
 * the transaction's own references from text that only looks like one. */
function withMarks(
  answer: Json,
  owns: (reference: string) => boolean,
): { readonly answer: Json; readonly references: string[] } {
  const references: string[] = [];
  const indexOf = (reference: string) => {
    const known = references.indexOf(reference);
    return known === -1 ? references.push(reference) - 1 : known;
  };
  const mark = (value: Json): Json => {
    if (typeof value === "string") {
      if (isLocal(value) && owns(value)) return { [ID_MARK]: indexOf(value) };
      if (!value.startsWith(VERSION_PREFIX)) return value;
      return { [VERSION_MARK]: indexOf(value.slice(VERSION_PREFIX.length)) };
    }
    if (Array.isArray(value)) return value.map((member: Json) => mark(member));
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([name, member]) => [name, mark(member)]));
  };
  return { answer: mark(answer), references };
}

type Resolve = (reference: string) => { readonly id: string; readonly versionId: string | null };

function withoutMarks(answer: Json, references: readonly string[], resolve: Resolve): Json {
  const unmark = (value: Json): Json => {
    if (Array.isArray(value)) return value.map((member: Json) => unmark(member));
    if (!isObject(value)) return value;
    for (const name of [ID_MARK, VERSION_MARK]) {
      const index = value[name];
      if (typeof index !== "number") continue;
      const resolved = resolve(references[index] ?? "");
      if (name === ID_MARK) return resolved.id;
      if (resolved.versionId === null) throw new MedplumFailure("integrity");
      return resolved.versionId;
    }
    return Object.fromEntries(
      Object.entries(value).map(([name, member]) => [name, unmark(member)]),
    );
  };
  return unmark(answer);
}

/** A record a command changed, and the version it replaced; null when the command made it. */
export interface Effect {
  readonly reference: string;
  readonly priorVersion: string | null;
}

export interface ReceiptDraft {
  readonly scope: CommandScope;
  /** The Practitioner who gave the command; null for the public form and for jobs. */
  readonly author: string | null;
  readonly signature: CommandSignature;
  readonly action: string;
  readonly changeId: string;
  readonly answer: Json;
  /** Whether a reference belongs to the transaction this receipt is written in. */
  readonly owns: (reference: string) => boolean;
  readonly effects: readonly Effect[];
  /** Facts an Undo of this command needs that are not in the records themselves. */
  readonly facts?: Json;
  /** The change this one undid. */
  readonly undoes?: string | null;
  readonly at: string;
}

const referenceExtension = (name: string, reference: string): Extension => ({
  url: extensionUrl(name),
  valueReference: { reference },
});

export function toReceipt(draft: ReceiptDraft): Draft<"Basic"> {
  const { answer, references } = withMarks(draft.answer, draft.owns);
  return {
    resourceType: "Basic",
    code: recordCode(RECORD.receipt),
    identifier: [
      { system: IDENTIFIER.receipt, value: receiptName(draft.scope) },
      { system: IDENTIFIER.change, value: draft.changeId },
    ],
    created: draft.at.slice(0, 10),
    ...(draft.author === null ? {} : { author: refTo("Practitioner", draft.author) }),
    extension: [
      ...extCode("command-family", draft.scope.family),
      ...extString("command-action", draft.action),
      ...extString("key-epoch", draft.signature.epoch),
      ...extString("intent-digest", draft.signature.digest),
      ...extString("answer", JSON.stringify(answer)),
      ...references.map((reference) => referenceExtension("answer-reference", reference)),
      ...(draft.facts === undefined ? [] : extString("change-facts", JSON.stringify(draft.facts))),
      ...extString("undoes", draft.undoes ?? null),
      { url: extensionUrl("recorded"), valueInstant: draft.at },
      ...draft.effects.map((effect) =>
        extGroup("effect", [
          referenceExtension("effect-record", effect.reference),
          ...extString("prior-version", effect.priorVersion),
        ]),
      ),
    ],
  };
}

export interface Receipt {
  readonly id: string;
  readonly family: string;
  readonly action: string;
  readonly author: string | null;
  readonly signature: CommandSignature;
  readonly changeId: string;
  readonly undoes: string | null;
  readonly recordedAt: string;
  readonly facts: Json;
  readonly effects: readonly Effect[];
  readonly answer: Json;
  readonly answerReferences: readonly string[];
}

const parsed = (text: string | null): Json => {
  if (text === null) return null;
  try {
    return jsonSchema.parse(JSON.parse(text));
  } catch {
    throw new MedplumFailure("integrity");
  }
};

/** Reads a receipt back. One that is not whole is an incident, never a missing receipt. */
export function fromReceipt(receipt: Stored<Basic>): Receipt {
  const text = (name: string) => {
    const value = stringIn(receipt, name);
    if (value === null) throw new MedplumFailure("integrity");
    return value;
  };
  const changeId = receipt.identifier?.find(({ system }) => system === IDENTIFIER.change)?.value;
  const recordedAt = extensionOf(receipt, "recorded")?.valueInstant;
  if (changeId === undefined || recordedAt === undefined) throw new MedplumFailure("integrity");
  return {
    id: receipt.id,
    family: codeOf(receipt, "command-family") ?? "",
    action: text("command-action"),
    author: receipt.author?.reference?.split("/")[1] ?? null,
    signature: { epoch: text("key-epoch"), digest: text("intent-digest") },
    changeId,
    undoes: stringIn(receipt, "undoes"),
    recordedAt: new Date(recordedAt).toISOString(),
    facts: parsed(stringIn(receipt, "change-facts")),
    effects: extensionsOf(receipt, "effect").map((effect) => ({
      reference: extensionOf(effect, "effect-record")?.valueReference?.reference ?? "",
      priorVersion: stringIn(effect, "prior-version"),
    })),
    answer: parsed(text("answer")),
    answerReferences: extensionsOf(receipt, "answer-reference").map(
      (extension) => extension.valueReference?.reference ?? "",
    ),
  };
}

/** The answer a command that just committed gives, with the ids and versions it was given. */
export function answerOf(answer: Json, committed: Committed): Json {
  const marked = withMarks(answer, (reference) => committed.has(reference));
  return withoutMarks(marked.answer, marked.references, (reference) => {
    const record = committed.get(reference);
    if (record !== undefined) return { id: record.id, versionId: record.versionId };
    if (!isLocalReference(reference)) throw new MedplumFailure("integrity");
    return { id: reference.split("/")[1], versionId: null };
  });
}

export const versionedReferences = ({ answer, answerReferences }: Receipt): readonly string[] => {
  const wanted = new Set<string>();
  const visit = (value: Json): void => {
    if (Array.isArray(value)) {
      for (const member of value as readonly Json[]) visit(member);
    } else if (isObject(value)) {
      const index = value[VERSION_MARK];
      if (typeof index === "number") wanted.add(answerReferences[index] ?? "");
      for (const member of Object.values(value)) visit(member);
    }
  };
  visit(answer);
  return [...wanted];
};

/** The answer a receipt recorded, given the version each record got from that same change. */
export const recordedAnswer = (receipt: Receipt, versions: ReadonlyMap<string, string>): Json =>
  withoutMarks(receipt.answer, receipt.answerReferences, (reference) => {
    if (!isLocalReference(reference)) throw new MedplumFailure("integrity");
    return { id: reference.split("/")[1], versionId: versions.get(reference) ?? null };
  });
