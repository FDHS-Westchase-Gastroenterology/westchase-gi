import { z } from "zod";

import { CONTACT_COMPLETION_RESULTS, CONTACT_OUTCOMES } from "./workflow";
import type { CommandRejection } from "./workflow";

/* One staff decision about a request, as the card sends it. It carries what staff chose, never
   what it leads to: days stay as picked, so a retry after midnight still signs the same, and
   whether the request may take the decision is for the server to say, from the request as it is
   when the decision commits. */

const followUpChoiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("this_afternoon") }),
  z.strictObject({ kind: z.literal("tomorrow_morning") }),
  z.strictObject({ kind: z.literal("friday") }),
  z.strictObject({ kind: z.literal("day"), date: z.iso.date() }),
]);

const requestCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("record_contact_attempt"),
    outcome: z.enum(CONTACT_OUTCOMES),
    callAgain: followUpChoiceSchema,
  }),
  /* No call: the contact fact and the closure in one decision, so that leaving out a callback
     day above stays an error. */
  z.strictObject({
    kind: z.literal("record_contact_and_close"),
    outcome: z.enum(CONTACT_COMPLETION_RESULTS),
  }),
  z.strictObject({ kind: z.literal("close_request"), reason: z.literal("not_actionable") }),
]);

export type RequestCommand = Readonly<z.infer<typeof requestCommandSchema>>;

export const requestCommandInputSchema = z.strictObject({
  requestId: z.uuid(),
  /** The version staff saw, handed back as it was given. */
  expectedVersion: z.string().min(1).max(64),
  idempotencyKey: z.uuid(),
  command: requestCommandSchema,
  note: z
    .string()
    .min(1)
    .max(2000)
    .refine((value) => value === value.trim())
    .optional(),
});

export type RequestCommandInput = Readonly<z.infer<typeof requestCommandInputSchema>>;

export type RequestCommandOutcome =
  /** The call-again time the choice came to, if it set one. */
  | { readonly ok: true; readonly callAgainAt: string | null }
  | { readonly ok: false; readonly code: CommandRejection };
