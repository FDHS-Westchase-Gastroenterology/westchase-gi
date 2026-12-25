import "server-only";

import { createHmac } from "node:crypto";

import type { Json, JsonObject } from "@/platform/json";

/* Every portal command carries a signature the database stores beside its idempotency key, so a
   key sent again with different work is refused instead of answered with the first result.
   Stored signatures outlive a deploy: the label, the field order and the key below must keep
   producing the same bytes, which test/unit/db/command-signature.test.ts holds them to. */

interface CommandSigning {
  /** Keeps one area's signatures from matching another's: `wgi:<label>:v1`. */
  readonly label: `${string}-command`;
  /** Fields of `command` that are signed only when they hold a value. They joined the contract
   * after signatures were stored, and a command without them must still sign the same. */
  readonly omitWhenNull?: readonly string[];
  /** Sign with a key derived from the service-role key when no signing key is configured,
   * where the other areas use the service-role key itself. */
  readonly derivesKey?: boolean;
}

function setting(name: string): string | null {
  const value = process.env[name]?.trim();
  return value === undefined || value === "" ? null : value;
}

function signingKey(derives: boolean): string | Buffer | null {
  const configured = setting("WORKFLOW_COMMAND_HMAC_KEY");
  if (configured !== null) return configured;
  const serviceRoleKey = setting("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceRoleKey === null || !derives) return serviceRoleKey;
  return createHmac("sha256", serviceRoleKey).update("wgi:workflow-command-key:v1").digest();
}

/** Signs text that belongs to a command; null when the server holds no signing key. */
export function signText(signing: Readonly<CommandSigning>, text: string): string | null {
  const key = signingKey(signing.derivesKey === true);
  if (key === null) return null;
  return createHmac("sha256", key).update(`wgi:${signing.label}:v1\0`).update(text).digest("hex");
}

/**
 * Signs a command's validated intent, field by field in the order given; null when the server
 * holds no signing key.
 */
export function signCommand(
  signing: Readonly<CommandSigning>,
  intent: Readonly<{ command: JsonObject } & Record<string, Json>>,
): string | null {
  const omitted = new Set(signing.omitWhenNull);
  const command = Object.fromEntries(
    Object.entries(intent.command).filter(
      ([field, value]) => value !== null || !omitted.has(field),
    ),
  );
  return signText(signing, JSON.stringify({ ...intent, command }));
}
