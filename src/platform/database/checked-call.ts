import "server-only";

import type { z } from "zod";

import type { Actor } from "@/platform/session/auth";

import { call } from "./call";
import type { CallConnection, Unavailable } from "./call";
import type { DatabaseFunctionArgs, DatabaseFunctionName } from "./function-types";

interface InvalidCommand {
  readonly ok: false;
  readonly code: "invalid_command";
}

/** One database function an actor calls with input that is checked first. */
interface CheckedCall<
  Name extends DatabaseFunctionName,
  Input extends z.ZodType,
  Args extends DatabaseFunctionArgs[Name],
  Reply extends z.ZodType,
> {
  readonly name: Name;
  readonly input: Input;
  /** Names the arguments. TypeScript lets a returned object carry names its type does not have,
      so `never` refuses the ones the function does not take. */
  readonly args: (
    actor: Actor,
    input: z.output<Input>,
  ) => Args & Readonly<Record<Exclude<keyof Args, keyof DatabaseFunctionArgs[Name]>, never>>;
  readonly reply: Reply;
}

/**
 * Makes the function that runs one database function for an actor. It answers `invalid_command`
 * without calling the database when `input` refuses what it was given, and otherwise answers as
 * `call` does.
 */
export function checkedCall<
  Name extends DatabaseFunctionName,
  Input extends z.ZodType,
  Args extends DatabaseFunctionArgs[Name],
  Reply extends z.ZodType,
>({ name, input: schema, args, reply }: CheckedCall<Name, Input, Args, Reply>) {
  return async (
    actor: Actor,
    input: Readonly<z.input<Input>>,
    db?: CallConnection,
  ): Promise<z.output<Reply> | Unavailable | InvalidCommand> => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid_command" };
    return call(name, args(actor, parsed.data), reply, db);
  };
}
