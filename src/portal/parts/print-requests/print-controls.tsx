"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Printer } from "@/design/icons";
import { useOutputGuard } from "@/design/output-feedback";
import { Button } from "@/design/ui/button";

async function afterNextPaint(): Promise<void> {
  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

export function PrintPacketControls({
  autoStart,
  count,
}: Readonly<{ autoStart: boolean; count: number }>) {
  const started = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const { begin, locked } = useOutputGuard({ releaseOnAfterPrint: true });

  const printPacket = useCallback((): void => {
    if (!begin()) return;
    started.current = true;
    setMessage("Print dialog is opening for this packet.");
    window.requestAnimationFrame(() => {
      window.print();
    });
  }, [begin]);

  useEffect(() => {
    if (!autoStart || started.current) return undefined;
    let cancelled = false;
    async function openPrintDialog() {
      if ("fonts" in document) await document.fonts.ready.catch(() => undefined);
      await afterNextPaint();
      if (!cancelled && !started.current) printPacket();
    }
    void openPrintDialog();
    return () => {
      cancelled = true;
    };
  }, [autoStart, printPacket]);

  return (
    <div className="portal-print-controls print-hide">
      <Button
        type="button"
        aria-disabled={locked || undefined}
        onClick={printPacket}
        className="aria-disabled:pointer-events-none aria-disabled:opacity-60"
      >
        <Printer className="h-[1.05rem] w-[1.05rem]" />
        Print {count} {count === 1 ? "request" : "requests"}
      </Button>
      {message === null ? null : (
        <p
          role="status"
          aria-atomic="true"
          data-testid="print-packet-feedback"
          className="portal-output-feedback"
        >
          {message}
        </p>
      )}
      <p>
        Printing creates a paper copy only. It does not mark any appointment request as contacted or
        assign it to a staff member.
      </p>
    </div>
  );
}
