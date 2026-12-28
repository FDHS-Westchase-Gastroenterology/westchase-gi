import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { Json, JsonObject } from "@/platform/json";

import { setting } from "./settings";

/* Every portal command carries a signature its receipt keeps beside the idempotency key, so a
   key sent again with different work is refused instead of answered with the first result.
   Receipts outlive a deploy and a key rotation: the label, the field order and the keys below
   must keep producing the same bytes, which test/unit/medplum/command-signature.test.ts holds
   them to. */

interface CommandSigning {
  /** Keeps one area's signatures from matching another's: `wgi:<label>:v1`. */
  readonly label: `${string}-command`;
  /** Fields of `command` that are signed only when they hold a value. They joined the contract
   * after signatures were stored, and a command without them must still sign the same. */
  readonly omitWhenNull?: readonly string[];
  /** Whether imported receipts of this area were signed with a key derived from the legacy key,
   * where the other areas used the legacy key itself. */
  readonly derivesKey?: boolean;
}

type IntentFields = Readonly<{ command: JsonObject } & Record<string, Json>>;

/** What a caller asked for, ready to be signed with any key. */
export interface CommandIntent {
  readonly signing: CommandSigning;
  /** The signed fields in their fixed order. Free text is signed on its own first, through
   * `sign`, so that a receipt can never be tested against guesses of a note. */
  readonly fields: (sign: (text: string) => string) => IntentFields;
}

/**
 * The intent of a command whose fields can all be signed as they are. Areas that give several
 * kinds of command under one label tell them apart by `action`. Regardless of parameter order,
 * the signed JSON field order is always `{ actorId, [action,] command }`.
 */
export const intentOf = (
  signing: CommandSigning,
  actor: { readonly id: string },
  command: JsonObject,
  action?: string,
): CommandIntent => ({
  signing,
  fields: () => ({
    actorId: actor.id,
    ...(action === undefined ? {} : { action }),
    command,
  }),
});

export interface CommandSignature {
  /** Which key signed: a digest of the key, or `legacy` for receipts imported at the cutover. */
  readonly epoch: string;
  readonly digest: string;
}

/** The epoch of receipts that were signed before the move to Medplum with the legacy key. */
export const LEGACY_EPOCH = "legacy";

type SigningKey = string | Buffer;

const epochOf = (key: string) =>
  createHash("sha256").update("wgi:command-key-epoch:v1\0").update(key).digest("hex").slice(0, 16);

const currentKey = () => setting("WORKFLOW_COMMAND_HMAC_KEY");

/** Keys that no longer sign but still prove what their receipts were for. */
const retiredKeys = () =>
  (setting("WORKFLOW_COMMAND_HMAC_RETIRED_KEYS") ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key !== "");

function keyOf(epoch: string, derives: boolean): SigningKey | null {
  if (epoch === LEGACY_EPOCH) {
    const legacy = setting("WORKFLOW_COMMAND_HMAC_LEGACY_KEY");
    if (legacy === null || !derives) return legacy;
    return createHmac("sha256", legacy).update("wgi:workflow-command-key:v1").digest();
  }
  const current = currentKey();
  return (
    [...(current === null ? [] : [current]), ...retiredKeys()].find(
      (key) => epochOf(key) === epoch,
    ) ?? null
  );
}

function digestWith(key: SigningKey, { signing, fields }: CommandIntent): string {
  const sign = (text: string) =>
    createHmac("sha256", key).update(`wgi:${signing.label}:v1\0`).update(text).digest("hex");
  const omitted = new Set(signing.omitWhenNull);
  const intent = fields(sign);
  const command = Object.fromEntries(
    Object.entries(intent.command).filter(
      ([field, value]) => value !== null || !omitted.has(field),
    ),
  );
  return sign(JSON.stringify({ ...intent, command }));
}

/** Signs a command's validated intent; null when the server holds no signing key. */
export function signIntent(intent: CommandIntent): CommandSignature | null {
  const key = currentKey();
  return key === null ? null : { epoch: epochOf(key), digest: digestWith(key, intent) };
}

/**
 * Whether a stored signature was made for this same intent, with whichever key signed it then. A
 * receipt whose key is gone proves nothing, so it never matches.
 */
export function matchesSignature(intent: CommandIntent, stored: CommandSignature): boolean {
  const key = keyOf(stored.epoch, intent.signing.derivesKey === true);
  if (key === null) return false;
  const digest = Buffer.from(digestWith(key, intent), "hex");
  const expected = Buffer.from(stored.digest, "hex");
  return digest.length === expected.length && timingSafeEqual(digest, expected);
}
