"use client";

import { cn } from "cn";
import { createContext, use, useEffect, useMemo, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { useOutputGuard } from "@/design/output-feedback";
import { Button } from "@/design/ui/button";
import type { ReviewTargetKey } from "@/portal/screens/flyers/review-flyers";

/* Review flyers print marks, single-click output guards, and inline status banner. */

export type PrintTarget = Readonly<
  { mark: ReviewTargetKey | "all" } | { mark: "several"; chosen: readonly ReviewTargetKey[] }
>;

interface FlyerFeedbackValue {
  readonly message: string | null;
  readonly say: (message: string) => void;
}

const FlyerFeedbackContext = createContext<FlyerFeedbackValue | null>(null);

function useFlyerFeedback(): FlyerFeedbackValue {
  const value = use(FlyerFeedbackContext);
  if (value === null) throw new Error("Flyer output must render inside FlyerFeedbackProvider.");
  return value;
}

export function FlyerFeedbackProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [message, setMessage] = useState<string | null>(null);
  const value = useMemo(() => ({ message, say: setMessage }), [message]);
  return <FlyerFeedbackContext value={value}>{children}</FlyerFeedbackContext>;
}

export function FlyerFeedbackMessage() {
  const { message } = useFlyerFeedback();
  return message === null ? null : (
    <p
      role="status"
      aria-atomic="true"
      data-testid="review-flyer-output-feedback"
      className="portal-output-feedback"
    >
      {message}
    </p>
  );
}

function clearPrintMarks() {
  delete document.body.dataset.reviewFlyerPrint;
  for (const flyer of document.querySelectorAll("[data-review-flyer-chosen]")) {
    flyer.removeAttribute("data-review-flyer-chosen");
  }
}

export function usePrintMarks() {
  useEffect(() => {
    const beforePrint = () => {
      if ((document.body.dataset.reviewFlyerPrint ?? "") === "") {
        document.body.dataset.reviewFlyerPrint = "practice";
      }
    };
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", clearPrintMarks);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", clearPrintMarks);
      clearPrintMarks();
    };
  }, []);
}

export function useFlyerPrint() {
  const { say } = useFlyerFeedback();
  const { begin, locked } = useOutputGuard({ releaseOnAfterPrint: true });

  function print(target: PrintTarget, message: string) {
    if (!begin()) return;
    say(message);
    window.requestAnimationFrame(() => {
      clearPrintMarks();
      if (target.mark === "several") {
        for (const key of target.chosen) {
          document
            .querySelector(`[data-review-flyer="${key}"]`)
            ?.setAttribute("data-review-flyer-chosen", "");
        }
      }
      document.body.dataset.reviewFlyerPrint = target.mark;
      window.print();
    });
  }

  return { print, locked } as const;
}

export function useFlyerDownload() {
  const { say } = useFlyerFeedback();
  const { begin } = useOutputGuard();
  return (event: Readonly<{ preventDefault: () => void }>, message: string) => {
    if (!begin()) event.preventDefault();
    else say(message);
  };
}

export function FlyerPrintButton({
  target,
  message,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick"> &
  Readonly<{ target: PrintTarget; message: string }>) {
  const { print, locked } = useFlyerPrint();
  return (
    <Button
      aria-disabled={locked || undefined}
      className={cn("aria-disabled:pointer-events-none aria-disabled:opacity-60", className)}
      onClick={() => {
        print(target, message);
      }}
      {...props}
    />
  );
}
