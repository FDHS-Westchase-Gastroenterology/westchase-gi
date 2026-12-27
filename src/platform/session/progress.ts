import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { cookies } from "next/headers";
import { z } from "zod";

import { open, seal } from "@/platform/store/sealed";
import { table } from "@/platform/store/stores";
import { isLive, secondsAt, StoreUnavailable } from "@/platform/store/table";

import { PortalUnavailableError } from "./availability";
import { PROGRESS_COOKIE, progressCookie } from "./cookies";

/* A sign-in between the password and the authenticator's code, or a password setup between the
   opened link and the new password. It lasts ten minutes and grants nothing by itself. What it
   carries is sealed in the server's store: the browser has only its handle. */

const PREFIX = "progress#";
const VALID_SECONDS = 10 * 60;

const progressSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("factor"),
    login: z.string(),
    verifier: z.string(),
    /** Set while the person is setting up an authenticator and has none yet. */
    setup: z.object({ uri: z.string(), image: z.string() }).nullable(),
  }),
  z.object({
    kind: z.literal("password"),
    flow: z.enum(["invite", "recovery"]),
    memberId: z.string(),
    grant: z.object({ id: z.string(), secret: z.string() }),
  }),
]);
export type Progress = z.output<typeof progressSchema>;
export type FactorProgress = Extract<Progress, { kind: "factor" }>;
export type PasswordProgress = Extract<Progress, { kind: "password" }>;

const keyOf = (handle: string) => ({
  sessionId: `${PREFIX}${createHash("sha256").update(handle).digest("hex")}`,
});

/** Remembers how far the person has come, in place of whatever they had started before. */
export async function keepProgress(progress: Progress): Promise<void> {
  await endProgress();
  const handle = randomBytes(32).toString("base64url");
  const key = keyOf(handle);
  await table("sessions").create(key, {
    progress: seal(JSON.stringify(progress), key.sessionId),
    expiresAt: secondsAt(Date.now()) + VALID_SECONDS,
  });
  const jar = await cookies();
  jar.set(PROGRESS_COOKIE, handle, progressCookie(VALID_SECONDS));
}

/** Where the person is, or null when they have to start again. */
export async function readProgress(): Promise<Progress | null> {
  const jar = await cookies();
  const handle = jar.get(PROGRESS_COOKIE)?.value;
  if (handle === undefined || handle === "") return null;
  const key = keyOf(handle);
  try {
    const item = await table("sessions").get(key);
    if (!isLive(item, secondsAt(Date.now())) || typeof item.progress !== "string") return null;
    const text = open(item.progress, key.sessionId);
    if (text === null) return null;
    const parsed: unknown = JSON.parse(text);
    return progressSchema.parse(parsed);
  } catch (error) {
    if (error instanceof StoreUnavailable) throw new PortalUnavailableError();
    throw error;
  }
}

/** Forgets it. A store that cannot be reached lets it run out by itself. */
export async function endProgress(): Promise<void> {
  const jar = await cookies();
  const handle = jar.get(PROGRESS_COOKIE)?.value;
  if (handle === undefined || handle === "") return;
  jar.set(PROGRESS_COOKIE, "", progressCookie(0));
  await table("sessions")
    .remove(keyOf(handle))
    .catch(() => undefined);
}
