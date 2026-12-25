import "server-only";

import type { z } from "zod";

import type { JsonObject } from "@/platform/json";
import type { Actor } from "@/platform/session/auth";

import { call } from "./call";
import type { CallConnection, Unavailable } from "./call";
import { signCommand } from "./command-signature";

/** The functions that apply one signed command and keep its receipt. */
type CommandFunctionName =
  | "portal_execute_billing_command"
  | "portal_execute_clinical_command"
  | "portal_execute_patient_command"
  | "portal_save_scheduling_settings"
  | "portal_set_booking_interval"
  | "portal_set_provider_day_hours"
  | "portal_undo_provider_day_hours";

interface Command {
  readonly label: `${string}-command`;
  /** Signed with the command where one label covers several functions. */
  readonly action?: string;
  readonly idempotencyKey: string;
  readonly command: JsonObject;
}

/**
 * Signs a validated command and sends it, or answers `unavailable` when the server holds no
 * signing key. The command's fields reach receipts and audit metadata only as a keyed digest.
 */
export async function callCommand<Schema extends z.ZodType>(
  name: CommandFunctionName,
  actor: Actor,
  { label, action, idempotencyKey, command }: Command,
  schema: Schema,
  db?: CallConnection,
): Promise<z.output<Schema> | Unavailable> {
  const scope: JsonObject = action === undefined ? {} : { action };
  const fingerprint = signCommand({ label }, { actorId: actor.id, ...scope, command });
  if (fingerprint === null) return { ok: false, code: "unavailable" };
  return call(
    name,
    {
      p_actor_id: actor.id,
      p_idempotency_key: idempotencyKey,
      p_fingerprint: fingerprint,
      p_command: command,
    },
    schema,
    db,
  );
}
