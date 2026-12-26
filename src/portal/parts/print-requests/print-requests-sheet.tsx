"use client";

import { useState } from "react";

import { Printer } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { Dialog, DialogDescription, DialogTitle, DialogTrigger } from "@/design/ui/dialog";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { PortalDialogContent } from "@/portal/parts/shell/portal-dialog";

import { PrintSheetBody, PrintSheetUnavailable } from "./print-sheet-body";

import "@/portal/parts/shell/header-commands.css";
import "./print-requests.css";

/* Print requests, opened from Home's header (issue #332, P1–P4). A modal
   dialog wearing Home's glass (portal-workbench.css "Glass sheets") over
   the dimmed line, the way Add request opens beside it. Its filters are its
   own: every open starts from Home's filters exactly as the URL has them,
   and nothing the sheet changes reaches Home or survives the next open.
   Printing changes no status, so there is nothing to confirm or undo.

   The header button stays enabled when nothing can print: the sheet says
   why, and a dimmed header button could not (HIG Feedback).

   The body is mounted fresh on every open and stays through the exit, so
   the sheet leaves showing what it showed. Its key is the open count, for
   an open that interrupts the exit. */

interface Opening {
  readonly count: number;
  readonly search: string;
  readonly at: string;
}

export function PrintRequestsSheet({
  lines,
  nowMs,
  closedCapped,
  printedBy,
}: Readonly<{
  /** Home's lines as Home builds them; null when the queue read failed. */
  lines: readonly Readonly<HomeLine>[] | null;
  nowMs: number;
  closedCapped: boolean;
  /** The signed-in staff member, for the printed footer. */
  printedBy: string | null;
}>) {
  const [opening, setOpening] = useState<Opening>({ count: 0, search: "", at: "" });

  return (
    <Dialog
      closeOnOutsidePress={false}
      onOpenChange={(open) => {
        if (!open) return;
        setOpening(({ count }) => ({
          count: count + 1,
          search: window.location.search,
          at: new Date().toISOString(),
        }));
      }}
    >
      <DialogTrigger
        data-testid="home-print-requests"
        render={<Button variant="outline" className="wgi-cmd" />}
      >
        <Printer data-icon="inline-start" />
        Print requests…
      </DialogTrigger>
      <PortalDialogContent
        glass
        className="wgi-print-sheet"
        data-testid="print-requests-sheet"
        /* Keys work the moment the sheet opens: focus lands on the
           highlighted row's box, not on Add filter. */
        initialFocus='[data-highlighted] [data-roving="control"]'
      >
        <header className="wgi-glass-sheet-header">
          <DialogTitle>Print requests</DialogTitle>
          <DialogDescription>
            Filters here don&rsquo;t change Home, and printing changes no status.
          </DialogDescription>
        </header>
        {lines === null ? (
          <PrintSheetUnavailable />
        ) : (
          <PrintSheetBody
            key={opening.count}
            lines={lines}
            nowMs={nowMs}
            closedCapped={closedCapped}
            search={opening.search}
            printedAt={opening.at}
            printedBy={printedBy}
          />
        )}
      </PortalDialogContent>
    </Dialog>
  );
}
