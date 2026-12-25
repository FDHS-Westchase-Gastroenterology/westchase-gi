import { commandRequest } from "@/domains/requests/actions";
import type {
  RequestCommandInput,
  RequestCommandOutcome,
} from "@/domains/requests/contract/command";

import { failureFor } from "./record-card-model";
import type { CardFailure } from "./record-card-model";

/** A save that did not succeed, as the rejection the toast follows: the card's
   failure rides on the error, so the toast and the card read one rule. */
export class CardSaveError extends Error {
  readonly failure: CardFailure;

  constructor(failure: Readonly<CardFailure>, options?: Readonly<ErrorOptions>) {
    super(failure.message, options);
    this.name = "CardSaveError";
    this.failure = failure;
  }
}

/** The failure a rejected save means, whatever shape its cause arrived in. A
   thrown action (the network, an expired session) is an uncertain outcome:
   the request may have reached the server. */
export function failureOf(cause: unknown): CardFailure {
  return cause instanceof CardSaveError ? cause.failure : failureFor("unavailable");
}

/** One decision as one promise with the card's meaning of success: it resolves
   only once the server confirmed the command and rejects with a CardSaveError
   otherwise, so `toast.promise` and the card settle on the same outcome. */
export async function saveDecision(
  input: RequestCommandInput,
): Promise<Extract<RequestCommandOutcome, { ok: true }>> {
  let result: RequestCommandOutcome;
  try {
    result = await commandRequest(input);
  } catch (reason) {
    throw new CardSaveError(failureFor("unavailable"), { cause: reason });
  }
  if (result.ok) return result;
  throw new CardSaveError(failureFor(result.code));
}
