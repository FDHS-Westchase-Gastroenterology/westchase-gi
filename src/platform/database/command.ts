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

interface InvalidCommand {
  readonly ok: false;
  readonly code: "invalid_command";
}

interface CheckedCommand<
  Input extends z.ZodType<{ readonly idempotencyKey: string; readonly command: JsonObject }>,
  Reply extends z.ZodType,
> {
  readonly name: CommandFunctionName | ((input: z.output<Input>) => CommandFunctionName);
  readonly label: `${string}-command`;
  /** Signed with the command where one label covers several functions. */
  readonly action?: string;
  readonly input: Input;
  readonly reply: Reply;
}

/**
 * Makes the function that validates, signs, and sends one database command for an actor.
 * Answers `invalid_command` on schema failure and `unavailable` when no signing key is set.
 */
export function checkedCommand<
  Input extends z.ZodType<{ readonly idempotencyKey: string; readonly command: JsonObject }>,
  Reply extends z.ZodType,
>({ name, label, action, input: schema, reply }: CheckedCommand<Input, Reply>) {
  return async (
    actor: Actor,
    input: Readonly<z.input<Input>>,
    db?: CallConnection,
  ): Promise<z.output<Reply> | Unavailable | InvalidCommand> => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid_command" };
    const { idempotencyKey, command } = parsed.data;
    const scope: JsonObject = action === undefined ? {} : { action };
    const fingerprint = signCommand({ label }, { actorId: actor.id, ...scope, command });
    if (fingerprint === null) return { ok: false, code: "unavailable" };
    return call(
      typeof name === "function" ? name(parsed.data) : name,
      {
        p_actor_id: actor.id,
        p_idempotency_key: idempotencyKey,
        p_fingerprint: fingerprint,
        p_command: command,
      },
      reply,
      db,
    );
  };
}
