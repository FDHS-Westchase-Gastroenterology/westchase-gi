import { toast } from "@ui-sdk/react/toast";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { commandRequest } from "@/domains/requests/actions";
import type {
  RequestCommand,
  RequestCommandInput,
  RequestCommandOutcome,
} from "@/domains/requests/contract/command";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

import { failureFor, savedMessage } from "./record-card-model";
import type { CardFailure } from "./record-card-model";

class CardSaveError extends Error {
  readonly failure: CardFailure;

  constructor(failure: Readonly<CardFailure>) {
    super(failure.message);
    this.name = "CardSaveError";
    this.failure = failure;
  }
}

function failureOf(cause: unknown): CardFailure {
  return cause instanceof CardSaveError ? cause.failure : failureFor("unavailable");
}

async function saveDecision(
  input: Readonly<Omit<RequestCommandInput, "idempotencyKey">>,
  toastId: string,
): Promise<Extract<RequestCommandOutcome, { ok: true }>> {
  const result = await confirmSave(
    async (idempotencyKey) => commandRequest({ ...input, idempotencyKey }),
    toastId,
  );
  if (result.ok) return result;
  throw new CardSaveError(failureFor(result.code));
}

/* The commit: one decision sent, the feedback line it earns, and the ways a
   save can fail. The save is one promise the toast follows (ui/toaster.tsx,
   mounted in the portal layout so the result outlives this card): "Saving…"
   while the action runs, the saved line once the server confirmed it, the
   failure otherwise. A save whose answer was lost keeps the card waiting and
   the same toast open while it is asked about (confirm-save.ts); closing that
   toast lifts the lock, and the next Save is a new attempt, which the version
   check keeps honest. */
export function useRecordCommit(line: Readonly<HomeLine>, onSaved: () => void) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function save(command: RequestCommand) {
    if (pending) return;
    const toastId = `home-save:${crypto.randomUUID()}`;
    const outcome = saveDecision(
      { requestId: line.id, expectedVersion: line.version, command },
      toastId,
    );
    toast.promise(
      outcome,
      {
        loading: "Saving…",
        success: (result) => savedMessage(command, line.name, result.callAgainAt),
        error: (cause) => failureOf(cause).message,
      },
      { id: toastId },
    );

    startTransition(async () => {
      try {
        await outcome;
      } catch (cause) {
        if (failureOf(cause).refresh) router.refresh();
        return;
      }
      onSaved();
      router.refresh();
    });
  }

  return { pending, save };
}
