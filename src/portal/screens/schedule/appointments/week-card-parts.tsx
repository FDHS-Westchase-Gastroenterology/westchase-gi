"use client";

import { useRouter } from "next/navigation";
import { startTransition, useRef, useState } from "react";
import type { ReactNode } from "react";

import { showUndoToast } from "@/design/ui/undo-toast";
import { undoAppointmentChange } from "@/domains/scheduling/actions";
import type { WeekCommandOutcome, WeekCommandRequest } from "@/domains/scheduling/actions";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

import { failureMessage } from "./week-card-model";

import "@/portal/screens/schedule/week/schedule-week.css";

/* What the week's click cards (week-cards.tsx) share: their handlers, the
   failure line, one command in flight at a time, and the undo toast a
   landed command raises on the week and the day. */

/** The words a command's toast says once it lands. */
export interface Said {
  readonly headline: string;
  /** The line under the headline. */
  readonly detail: string | null;
  /** A cancel's line depends on where the server moved its request, so it
     is read from the landed request and takes the place of `detail`. */
  readonly detailAfter?: (request: WeekCommandRequest | null) => string;
}

/** What a landed command names: the appointment and its new version, which
   Undo sends back, and the toast's words. */
interface Landed {
  readonly id: string;
  readonly version: string;
  /** "James Okonkwo is booked": the toast, over its detail. */
  readonly headline: string;
  readonly detail: string | null;
  /** The request the command moved with the appointment; its Undo sends
     the request's new version back. */
  readonly request: WeekCommandRequest | null;
}

export type DoneHandler = (landed: Landed) => void;

/** Who a record opens on before it is read: its header is never empty. */
export interface RecordHint {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
}

export function CardError({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <p role="alert" className="wgi-week-card-error">
      {children}
    </p>
  );
}

/** One command at a time: a double press cannot send it twice, and the card
   stays held until it is known how the command ended (confirm-save.ts). */
export function useCommand(onDone: DoneHandler) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  function run(
    attempt: (idempotencyKey: string) => Promise<WeekCommandOutcome>,
    said: Readonly<Said>,
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    startTransition(async () => {
      try {
        const outcome = await confirmSave(attempt);
        if (outcome.ok) {
          onDone({
            id: outcome.id,
            version: outcome.version,
            headline: said.headline,
            detail: said.detailAfter?.(outcome.request) ?? said.detail,
            request: outcome.request,
          });
          return;
        }
        setError(failureMessage(outcome.code));
        if (outcome.code === "pending") router.refresh();
      } finally {
        busy.current = false;
        setPending(false);
      }
    });
  }

  return {
    pending,
    error,
    run,
    clear: () => {
      setError(null);
    },
  };
}

/** Says a landed change with Undo, and re-reads the page. Undo sends the
   appointment's new version, and the request's when the change moved one,
   so the server can tell the change is still the latest. */
export function useUndoLanded() {
  const router = useRouter();
  return function landed(change: Readonly<Landed>) {
    showUndoToast({
      headline: change.headline,
      detail: change.detail,
      undo: async () => {
        const outcome = await confirmSave(async (idempotencyKey) =>
          undoAppointmentChange({
            idempotencyKey,
            id: change.id,
            expectedVersion: change.version,
            requestVersion: change.request?.version ?? null,
          }),
        );
        return outcome.ok
          ? { ok: true, message: "Undone." }
          : { ok: false, message: failureMessage(outcome.code) };
      },
      onSettled: () => {
        router.refresh();
      },
    });
    router.refresh();
  };
}
