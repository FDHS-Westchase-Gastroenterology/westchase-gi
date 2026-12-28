import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { setting } from "@/platform/medplum/settings";

/* The identity of one form as it was handed out. The server signs it, so nobody can make their
   own, and the form sends it back with every try: that is what lets a double click, a retry or a
   lost answer end in one request. It says nothing about the visitor. */

const VERSION = "v1";
/** Long enough for a form left open overnight, short enough that an old page asks to be reloaded. */
const VALID_MS = 24 * 60 * 60_000;
const FORMAT =
  /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(\d{13})\.([A-Za-z0-9_-]{43})$/u;

/** The key that signs, then the ones that still verify a form handed out before a rotation. */
const keys = (): readonly string[] =>
  [
    setting("INTAKE_SUBMISSION_KEY"),
    ...(setting("INTAKE_SUBMISSION_RETIRED_KEYS") ?? "").split(","),
  ]
    .map((key) => key?.trim() ?? "")
    .filter((key) => key.length >= 32);

const seal = (key: string, body: string) =>
  createHmac("sha256", key).update("wgi:intake-submission:v1\0").update(body).digest();

/**
 * A new identity for a form about to be shown. Null when no key is set: the page still shows its
 * phone number and its form, and a send then answers that it could not be received.
 */
export function issueSubmission(now = Date.now()): string | null {
  const key = keys().at(0);
  if (key === undefined) return null;
  const body = `${VERSION}.${randomUUID()}.${now + VALID_MS}`;
  return `${body}.${seal(key, body).toString("base64url")}`;
}

export type SubmissionCheck =
  | { readonly ok: true; readonly id: string }
  /** `expired` covers a missing, altered or outdated identity alike: each needs a fresh page. */
  | { readonly ok: false; readonly code: "expired" | "unavailable" };

export function verifySubmission(token: unknown, now = Date.now()): SubmissionCheck {
  const accepted = keys();
  if (accepted.length === 0) return { ok: false, code: "unavailable" };
  const match = typeof token === "string" ? FORMAT.exec(token) : null;
  if (match === null) return { ok: false, code: "expired" };
  const [, id, expiry, signature] = match;
  const given = Buffer.from(signature, "base64url");
  const body = `${VERSION}.${id}.${expiry}`;
  const genuine = accepted.some((key) => {
    const expected = seal(key, body);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return genuine && Number(expiry) > now ? { ok: true, id } : { ok: false, code: "expired" };
}
