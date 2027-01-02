"use client";

import { useRouter } from "next/navigation";
import { startTransition, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Clock, MapPin, User } from "@/design/icons";
import { showUndoToast } from "@/design/ui/undo-toast";
import { undoAppointmentChange } from "@/domains/scheduling/actions";
import type { WeekCommandOutcome } from "@/domains/scheduling/actions";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

import { failureMessage } from "./week-card-model";

import "@/portal/screens/schedule/week/schedule-week.css";

/* What the week's click cards (week-cards.tsx) share: their handlers, the
   failure line, one command in flight at a time, and the undo toast a
   landed command raises on the week and the day. */

/** What a landed command names: the appointment and its new version, and the
   request it moved. Undo sends both versions back. */
type Landed = Extract<WeekCommandOutcome, { ok: true }>;

/** The words a command's toast says once it lands. */
export interface Said {
  /** "James Okonkwo is booked": the toast, over its detail. */
  readonly headline: string;
  /** The line under the headline. One that depends on the landing, as a
     cancel's does on where its request went, is worked out from it. */
  readonly detail: string | null | ((landed: Landed) => string);
}

export type DoneHandler = (landed: Landed, said: Said) => void;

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

export function CardFacts({
  when,
  provider,
  location,
}: Readonly<{ when: string; provider: string; location: string }>) {
  return (
    <ul className="wgi-week-card-facts">
      <li>
        <Clock width={16} height={16} />
        {when}
      </li>
      <li>
        <User width={16} height={16} />
        {provider}
      </li>
      <li>
        <MapPin width={16} height={16} />
        {location}
      </li>
    </ul>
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
          onDone(outcome, said);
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
export function useUndoLanded(): DoneHandler {
  const router = useRouter();
  return function landed(change, { headline, detail }) {
    showUndoToast({
      headline,
      detail: typeof detail === "function" ? detail(change) : detail,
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
