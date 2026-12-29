import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

import { z } from "zod";

import { isVercelPreview } from "@/platform/preview/environment";
import { open, seal } from "@/platform/store/sealed";
import { table } from "@/platform/store/stores";
import { isLive, secondsAt, StoreUnavailable } from "@/platform/store/table";
import type { Item, ItemTable } from "@/platform/store/table";

import { PortalUnavailableError } from "./availability";
import { refreshTokens, revokeSignIn } from "./identity-provider";
import type { TokenPair } from "./identity-provider";
import { readPreviewSession } from "./preview";

/* Finished sign-ins, one item each. The browser holds a random handle; the item is filed under
   the handle's hash and holds Medplum's tokens sealed, so neither the table nor the cookie alone
   opens anything. A session ends when nobody has used it for a while, when it has lasted a working
   day, or when the person's access record says every earlier sign-in is over. */

const PREFIX = "session#";
/** An open page asks often; writing the time of each request would only cost writes. */
const TOUCH_EVERY_MS = 60_000;
/** Tokens this close to their end are replaced before they are used. */
const REFRESH_BEFORE_MS = 60_000;
const REFRESH_LEASE_MS = 8000;
const REFRESH_POLL_MS = 150;

/** The longest either limit may be set to (docs/medplum-port-map.md, section 5.3). */
const LIMITS = {
  idle: { name: "SESSION_IDLE_MINUTES", fallback: 30, most: 8 * 60, unitMs: 60_000 },
  whole: { name: "SESSION_ABSOLUTE_HOURS", fallback: 12, most: 24, unitMs: 60 * 60_000 },
} as const;

function limitMs({ name, fallback, most, unitMs }: (typeof LIMITS)[keyof typeof LIMITS]): number {
  const configured = process.env[name]?.trim();
  if (configured === undefined || configured === "") return fallback * unitMs;
  if (!/^[1-9]\d*$/u.test(configured) || Number(configured) > most) {
    throw new Error(`${name} must be a whole number from 1 to ${most}`);
  }
  return Number(configured) * unitMs;
}

/** How long a screen may be left before it signs itself out. */
export const idleLimitMs = () => limitMs(LIMITS.idle);

export interface PortalSession {
  readonly memberId: string;
  readonly accessToken: string;
  /** When this sign-in finished, in milliseconds since 1970. */
  readonly openedAt: number;
}

const tokensSchema = z.object({ access: z.string().min(1), refresh: z.string().min(1) });
type SealedTokens = z.output<typeof tokensSchema>;

const keyOf = (handle: string) => ({
  sessionId: `${PREFIX}${createHash("sha256").update(handle).digest("hex")}`,
});

/** An item's end: idle from now, and never past the longest a session lasts. */
const endOf = (openedAt: number, seenAt: number) =>
  secondsAt(Math.min(seenAt + limitMs(LIMITS.idle), openedAt + limitMs(LIMITS.whole)));

const sealTokens = (owner: string, tokens: Readonly<TokenPair>): Item => ({
  tokens: seal(JSON.stringify({ access: tokens.accessToken, refresh: tokens.refreshToken }), owner),
  accessExpiresAt: tokens.accessExpiresAt,
});

function openTokens(item: Item, owner: string): SealedTokens | null {
  const text = typeof item.tokens === "string" ? open(item.tokens, owner) : null;
  if (text === null) return null;
  const parsed: unknown = JSON.parse(text);
  return tokensSchema.parse(parsed);
}

interface Options {
  readonly items?: ItemTable;
  readonly now?: () => number;
}

/** Files a finished sign-in under a new handle, which goes into the browser's cookie. */
export async function openSession(
  tokens: Readonly<TokenPair>,
  { items = table("sessions"), now = Date.now }: Options = {},
): Promise<{ readonly handle: string; readonly maxAgeSeconds: number }> {
  const handle = randomBytes(32).toString("base64url");
  const key = keyOf(handle);
  const openedAt = now();
  await items.create(key, {
    member: tokens.memberId,
    openedAt,
    seenAt: openedAt,
    version: 1,
    ...sealTokens(key.sessionId, tokens),
    expiresAt: endOf(openedAt, openedAt),
  });
  return { handle, maxAgeSeconds: limitMs(LIMITS.whole) / 1000 };
}

/**
 * Replaces tokens that are about to end. One request of a session does it while the others wait
 * for the result, because Medplum treats an old refresh token that comes back as a stolen one.
 */
async function refreshed(
  item: Item,
  key: ReturnType<typeof keyOf>,
  { items, now }: Required<Options>,
): Promise<Item | null> {
  const giveUpAt = now() + REFRESH_LEASE_MS;
  let current = item;
  for (;;) {
    const time = now();
    if (Number(current.accessExpiresAt) - REFRESH_BEFORE_MS > time) return current;
    const version = Number(current.version);
    const claim = { ...current, refreshingUntil: time + REFRESH_LEASE_MS, version: version + 1 };
    const free = Number(current.refreshingUntil ?? 0) <= time;
    // Each turn depends on what the last one found.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    if (free && (await items.replace(key, claim, version))) {
      const held = openTokens(current, key.sessionId);
      const fresh = held === null ? null : await refreshTokens(held.refresh);
      if (fresh === null) {
        await items.remove(key);
        return null;
      }
      const { refreshingUntil: _done, ...rest } = claim;
      const next = { ...rest, ...sealTokens(key.sessionId, fresh), version: version + 2 };
      await items.replace(key, next, version + 1);
      return next;
    }
    if (time > giveUpAt) throw new PortalUnavailableError();
    await wait(REFRESH_POLL_MS);
    const found = await items.get(key);
    if (!isLive(found, secondsAt(now()))) return null;
    current = found;
  }
}

/** What a handle stands for now, or null when that sign-in is over or never was. */
export async function readSession(
  handle: string,
  { items = table("sessions"), now = Date.now }: Options = {},
): Promise<PortalSession | null> {
  if (isVercelPreview()) return readPreviewSession(handle, now());
  const key = keyOf(handle);
  try {
    const found = await items.get(key);
    if (!isLive(found, secondsAt(now()))) return null;
    let item = await refreshed(found, key, { items, now });
    if (item === null) return null;
    const seenAt = now();
    if (seenAt - Number(item.seenAt) >= TOUCH_EVERY_MS) {
      const version = Number(item.version);
      const expiresAt = endOf(Number(item.openedAt), seenAt);
      const touched = { ...item, seenAt, expiresAt, version: version + 1 };
      // Another request of the same session may have done it first, which is as good.
      if (await items.replace(key, touched, version)) item = touched;
    }
    const tokens = openTokens(item, key.sessionId);
    if (tokens === null) return null;
    return {
      memberId: String(item.member),
      accessToken: tokens.access,
      openedAt: Number(item.openedAt),
    };
  } catch (error) {
    if (error instanceof StoreUnavailable) throw new PortalUnavailableError();
    throw error;
  }
}

/** Ends a sign-in here first and then at Medplum, whose answer the person need not wait out. */
export async function closeSession(
  handle: string,
  { items = table("sessions") }: Options = {},
): Promise<void> {
  if (isVercelPreview()) return;
  const key = keyOf(handle);
  const item = await items.get(key);
  await items.remove(key);
  const tokens = item === null ? null : openTokens(item, key.sessionId);
  if (tokens === null) return;
  try {
    await revokeSignIn(tokens.access);
  } catch {
    // Its tokens are gone from the only place that held them.
    console.error("[portal-auth] a sign-in was ended here but not confirmed upstream");
  }
}
