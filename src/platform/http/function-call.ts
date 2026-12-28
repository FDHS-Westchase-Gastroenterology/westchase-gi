import "server-only";

import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";

import { jsonSchema } from "@/platform/json";
import type { Json } from "@/platform/json";

/* Calls to the clinic's own functions outside its private network. */

let client: LambdaClient | null = null;

const lambda = () => (client ??= new LambdaClient({ maxAttempts: 1 }));

/**
 * Invokes a function once and waits for its answer. An error says nothing about whether the
 * function ran: it may have, and may still be running.
 */
export async function callFunction(name: string, event: Json, deadlineMs: number): Promise<Json> {
  const { FunctionError, Payload } = await lambda().send(
    new InvokeCommand({ FunctionName: name, Payload: Buffer.from(JSON.stringify(event)) }),
    { abortSignal: AbortSignal.timeout(deadlineMs) },
  );
  if (FunctionError !== undefined || Payload === undefined) throw new Error("No answer");
  return jsonSchema.parse(JSON.parse(Buffer.from(Payload).toString("utf8")));
}
