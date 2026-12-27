import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { table } from "./stores";
import { secondsAt } from "./table";
import type { ItemTable } from "./table";

/* Secrets that work once: the handle of a received request, an invitation, a password reset. Only
   a hash is stored, and the item outlives the secret so that a second use is told from a guess. */

const RETAINED_SECONDS = 60 * 60;

export interface OneUse {
  /** What the secret is for. A secret made for one purpose opens nothing else. */
  readonly purpose: "password-reset" | "request-received" | "staff-invitation";
  readonly validSeconds: number;
}

const hashOf = (purpose: string, secret: string) =>
  createHash("sha256").update(`wgi:one-use:${purpose}:v1\0`).update(secret).digest("hex");

/** Makes a secret that `redeem` accepts once, with what it should then answer. */
export async function issue(
  { purpose, validSeconds }: OneUse,
  subject: string,
  { tokens = table("confirmations"), now = Date.now() }: Options = {},
): Promise<string> {
  const secret = randomBytes(32).toString("base64url");
  const validUntil = secondsAt(now) + validSeconds;
  await tokens.create(
    { tokenHash: hashOf(purpose, secret) },
    { purpose, subject, validUntil, expiresAt: validUntil + RETAINED_SECONDS },
  );
  return secret;
}

interface Options {
  readonly tokens?: ItemTable;
  readonly now?: number;
}

/** Whether a secret would still be accepted, without using it up. */
export async function isRedeemable(
  purpose: OneUse["purpose"],
  secret: string,
  { tokens = table("confirmations"), now = Date.now() }: Options = {},
): Promise<boolean> {
  const item = await tokens.get({ tokenHash: hashOf(purpose, secret) });
  return item !== null && item.consumedAt === undefined && Number(item.validUntil) > secondsAt(now);
}

/** Uses a secret up and returns what it was issued for; null when it is unknown, late or used. */
export async function redeem(
  purpose: OneUse["purpose"],
  secret: string,
  { tokens = table("confirmations"), now = Date.now() }: Options = {},
): Promise<string | null> {
  const item = await tokens.consume({ tokenHash: hashOf(purpose, secret) }, secondsAt(now));
  if (item === null || Number(item.validUntil) <= secondsAt(now)) return null;
  return typeof item.subject === "string" ? item.subject : null;
}
