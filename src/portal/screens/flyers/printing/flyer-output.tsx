"use client";

import { cn } from "cn";
import { useEffect } from "react";
import type { ComponentProps } from "react";

import { useOutputGuard } from "@/design/output-feedback";
import { Button } from "@/design/ui/button";
import { usePortalFeedback } from "@/portal/parts/shell/feedback/portal-feedback";
import type { ReviewTargetKey } from "@/portal/screens/flyers/review-flyers";

/* How the Review flyers page prints and downloads (issue #357). Printing
   marks what to print on the page, then opens the browser's dialog; the
   print rules in globals.css show only the marked flyers, one to a page.
   Each action holds itself for a moment after it starts, so a double click
   opens one dialog or starts one download, and says what it started in the
   page's feedback line. */

export const FEEDBACK_SOURCE = "review-flyer-output";

/** One flyer, every flyer, or the ones chosen in Print several. */
export type PrintTarget = Readonly<
  { mark: ReviewTargetKey | "all" } | { mark: "several"; chosen: readonly ReviewTargetKey[] }
>;

/** Clear what the last print marked: the page's target and any chosen flyers. */
function clearPrintMarks() {
  delete document.body.dataset.reviewFlyerPrint;
  for (const flyer of document.querySelectorAll("[data-review-flyer-chosen]")) {
    flyer.removeAttribute("data-review-flyer-chosen");
  }
}

/** Default browser Print to the whole-practice flyer and clear print marks afterwards. */
export function usePrintMarks() {
  useEffect(() => {
    const beforePrint = () => {
      const currentPrint = document.body.dataset.reviewFlyerPrint;
      if (currentPrint === undefined || currentPrint === "") {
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

function printFlyers(target: PrintTarget) {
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
}

/** Open the print dialog for `target` once, and say so. */
export function useFlyerPrint() {
  const { publish } = usePortalFeedback();
  const { begin, locked } = useOutputGuard({ releaseOnAfterPrint: true });

  function print(target: PrintTarget, message: string) {
    if (!begin()) return;
    publish({ source: FEEDBACK_SOURCE, tone: "status", message });
    // The feedback line paints before the dialog blocks the page.
    window.requestAnimationFrame(() => {
      printFlyers(target);
    });
  }

  return { print, locked } as const;
}

/** Start a download once, and say so; a second click while it starts does nothing. */
export function useFlyerDownload() {
  const { publish } = usePortalFeedback();
  const { begin } = useOutputGuard();

  return function started(event: Readonly<{ preventDefault: () => void }>, message: string) {
    if (!begin()) {
      event.preventDefault();
      return;
    }
    publish({ source: FEEDBACK_SOURCE, tone: "status", message });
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
