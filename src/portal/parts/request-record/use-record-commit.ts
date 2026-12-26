import { toast } from "@ui-sdk/react/toast";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { commandRequest } from "@/domains/requests/actions";
import type {
  RequestCommand,
  RequestCommandInput,
  RequestCommandOutcome,
} from "@/domains/requests/contract/command";
import type { HomeLine } from "@/domains/requests/contract/home-line";

import { failureFor, savedMessage } from "./record-card-model";
import type { CardFailure } from "./record-card-model";

class CardSaveError extends Error {
  readonly failure: CardFailure;

  constructor(failure: Readonly<CardFailure>, options?: Readonly<ErrorOptions>) {
    super(failure.message, options);
    this.name = "CardSaveError";
    this.failure = failure;
  }
}

function failureOf(cause: unknown): CardFailure {
  return cause instanceof CardSaveError ? cause.failure : failureFor("unavailable");
}

async function saveDecision(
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

/* The commit: one decision sent, the feedback line it earns, and the three
   ways a save can fail. The save is one promise the
   toast follows (ui/toaster.tsx, mounted in the portal layout so
   the result outlives this card): "Saving…" while the action runs, the
   saved line once the server confirmed it, the failure otherwise. An
   uncertain failure keeps its toast open with Try again, which re-runs the
   same attempt under the same idempotency key and updates the same toast;
   closing that toast instead is the
   same choice as closing the card: the lock lifts and the next Save is a
   new attempt, which the version check keeps honest. Optimistic
   concurrency rides every attempt. */
export function useRecordCommit(line: Readonly<HomeLine>, onSaved: () => void) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<CardFailure | null>(null);
  const keyRef = useRef<string | null>(null);
  const lastRun = useRef<(() => void) | null>(null);

  function save(command: RequestCommand) {
    const attempt = () => {
      if (pending) return;
      setFailure(null);
      keyRef.current ??= crypto.randomUUID();
      const idempotencyKey = keyRef.current;
      const outcome = saveDecision({
        requestId: line.id,
        expectedVersion: line.version,
        idempotencyKey,
        command,
      });

      /* One toast per attempt, keyed by the attempt's identity: Try again
         updates it in place instead of stacking a second. An update merges
         over the toast it replaces, so the retry clears by name what an
         uncertain failure set. */
      toast.promise(
        outcome,
        {
          loading: "Saving…",
          success: (result) => savedMessage(command, line.name, result.callAgainAt),
          error: (cause) => {
            const next = failureOf(cause);
            if (!next.uncertain) return next.message;
            return {
              title: next.message,
              duration: Number.POSITIVE_INFINITY,
              /* Pressing it keeps the toast, which the retry updates. */
              action: { label: "Try again", dismiss: false, onAction: () => lastRun.current?.() },
              onDismiss: () => {
                keyRef.current = null;
                setFailure(null);
              },
            };
          },
        },
        { id: `home-save:${idempotencyKey}`, action: undefined, onDismiss: undefined },
      );

      startTransition(async () => {
        try {
          await outcome;
        } catch (cause) {
          const next = failureOf(cause);
          if (!next.uncertain) keyRef.current = null;
          setFailure(next);
          if (next.refresh) router.refresh();
          return;
        }
        keyRef.current = null;
        onSaved();
        router.refresh();
      });
    };
    lastRun.current = attempt;
    attempt();
  }

  return {
    pending,
    failure,
    clearFailure: () => {
      setFailure(null);
    },
    save,
  };
}
