import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { requiredSetting, setting } from "@/platform/medplum/settings";

/* Session tokens are stored under AES-256-GCM. The key exists only in the server's environment,
   the item's own id is authenticated with the text, so a sealed value moved to another session
   does not open, and a retired key still opens what it sealed until those sessions end. */

const VERSION = "v1";
const KEY_BYTES = 32;

function keyFrom(encoded: string): Buffer {
  const key = Buffer.from(encoded, "base64");
  if (key.length !== KEY_BYTES) throw new Error("A session key must be 32 bytes in base64");
  return key;
}

const nameOf = (key: Buffer) => createHash("sha256").update(key).digest("base64url").slice(0, 8);

const openingKeys = () =>
  [
    requiredSetting("SESSION_ENCRYPTION_KEY"),
    ...(setting("SESSION_ENCRYPTION_RETIRED_KEYS") ?? "").split(","),
  ]
    .map((encoded) => encoded.trim())
    .filter((encoded) => encoded !== "")
    .map((encoded) => keyFrom(encoded));

export function seal(text: string, owner: string): string {
  const [key] = openingKeys();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(owner));
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const parts = [nonce, cipher.getAuthTag(), sealed].map((part) => part.toString("base64url"));
  return [VERSION, nameOf(key), ...parts].join(".");
}

/** The sealed text, or null when it was altered, moved, or sealed with a key that is gone. */
export function open(sealed: string, owner: string): string | null {
  const parts = sealed.split(".");
  const [version, name, nonce, tag, text] = parts;
  if (version !== VERSION || parts.length !== 5) return null;
  const key = openingKeys().find((candidate) => nameOf(candidate) === name);
  if (key === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64url"))
      .setAAD(Buffer.from(owner))
      .setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(text, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
