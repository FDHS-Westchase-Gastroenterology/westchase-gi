"use client";

import { useCallback, useEffect, useRef } from "react";

import { Printer } from "@/design/icons";
import { useOutputGuard } from "@/design/output-feedback";
import { Button } from "@/design/ui/button";
import { usePortalFeedback } from "@/portal/parts/shell/feedback/portal-feedback";

async function afterNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

/** The packet page's one command. With `autoStart` the print dialog opens once the pages have
    painted; the button prints again. */
export function PrintPacketControls({ autoStart }: Readonly<{ autoStart: boolean }>) {
  const started = useRef(false);
  const { publish } = usePortalFeedback();
  const { begin, locked } = useOutputGuard({ releaseOnAfterPrint: true });

  const printPacket = useCallback((): void => {
    if (!begin()) return;
    started.current = true;
    publish({
      source: "print-packet",
      tone: "status",
      message: "Print dialog is opening for this packet.",
    });
    window.requestAnimationFrame(() => {
      window.print();
    });
  }, [begin, publish]);

  useEffect(() => {
    let cancelled = false;

    async function openPrintDialog() {
      if ("fonts" in document) {
        await document.fonts.ready.catch(() => undefined);
      }
      await afterNextPaint();
      if (cancelled || started.current) return;
      printPacket();
    }

    if (autoStart && !started.current) {
      void openPrintDialog();
    }

    return () => {
      cancelled = true;
    };
  }, [autoStart, printPacket]);

  return (
    <Button
      type="button"
      aria-disabled={locked || undefined}
      onClick={() => {
        printPacket();
      }}
      className="portal-command aria-disabled:pointer-events-none aria-disabled:opacity-60"
    >
      <Printer data-icon="inline-start" />
      Print
    </Button>
  );
}
