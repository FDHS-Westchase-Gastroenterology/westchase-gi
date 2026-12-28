import { createHmac, randomBytes } from "node:crypto";

/* The codes of an authenticator app (RFC 6238 as every app has it: SHA-1, six digits, thirty
   seconds), for the fictional server and for tests that have to type one. */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

/** A new key, written the way an app shows it. */
export function newTotpKey(): string {
  return Array.from(randomBytes(32), (byte) => ALPHABET.charAt(byte % ALPHABET.length)).join("");
}

function bytesOf(key: string): Buffer {
  const bits = Array.from(key.toUpperCase(), (letter) =>
    ALPHABET.indexOf(letter).toString(2).padStart(5, "0"),
  ).join("");
  return Buffer.from((bits.match(/.{8}/gu) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

export const totpStep = (at: number): number => Math.floor(at / STEP_MS);

/** The code an app shows for a key at one moment. */
export function totpCode(key: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(totpStep(at)));
  const digest = createHmac("sha1", bytesOf(key)).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 0xf;
  const number = digest.readUInt32BE(offset) & 0x7f_ff_ff_ff;
  return String(number % 1_000_000).padStart(6, "0");
}

/** The key inside the address an app scans. */
export const keyInSetupUri = (uri: string): string => new URL(uri).searchParams.get("secret") ?? "";
