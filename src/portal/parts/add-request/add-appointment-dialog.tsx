"use client";

import { useRef } from "react";

import type { DialogController, DialogFinalFocus } from "@/design/ui/controllers";
import { Dialog, DialogDescription, DialogTitle } from "@/design/ui/dialog";
import type { StaffRequestDraft } from "@/domains/requests/contract/intake";
import { PortalDialogContent } from "@/portal/parts/shell/portal-dialog";

import { clearLanded } from "./landed-request";
import { DISCARDED, StaffRequestForm } from "./staff-request-form";
import type { StaffRequestFormHandle } from "./staff-request-form";

/** What the form opens with when Find patient starts it (issue #356): the name, or the number, that was typed. */
export type StaffRequestPrefill = Readonly<Partial<Pick<StaffRequestDraft, "name" | "phone">>>;

/* Adding a walk-in or a phoned-in request opens over the page and closes
   back onto it. One dialog serves the whole portal, held by the shell
   (shell/commands/portal-commands.tsx): Home's button opens it empty, and
   Find patient opens it with the name or the number that found nobody.

   The form is mounted on open and unmounted on close, so a dismissed draft
   never survives to surprise the next person who opens it. The result is the
   form's toast: the dialog only closes, the new row is marked as landed
   (landed-request.ts) and the page under it is read again. Home's filter is
   never touched; when it hides the new row, the toast is the confirmation.

   Cancel and Escape are its ways out. Each asks the form first, however
   often it is pressed, because closing would drop the draft. */
export function AddRequestDialog({
  idempotencyKey,
  permalink,
  controller,
  finalFocus,
  onCreated,
}: Readonly<{
  /** Server-generated per page render, so a double submit cannot duplicate work. */
  idempotencyKey: string;
  /** The page the form posts back to without JavaScript. */
  permalink: string;
  controller: DialogController<StaffRequestPrefill>;
  /** Where focus goes on close, when not back to the button that opened it. */
  finalFocus?: DialogFinalFocus;
  /** The request exists and the dialog has closed over it. */
  onCreated: (requestId: string) => void;
}>) {
  const form = useRef<StaffRequestFormHandle>(null);

  return (
    <Dialog
      controller={controller}
      closeOnOutsidePress={false}
      onOpenChange={(open, details) => {
        /* A saved request and a discarded draft close without a question. */
        if (open || details.reason === "imperative" || details.returnValue === DISCARDED) return;
        if (form.current?.mayClose() === false) details.cancel();
      }}
    >
      <PortalDialogContent<StaffRequestPrefill>
        sheet
        className="portal-add-appointment"
        data-testid="add-appointment-dialog"
        finalFocus={finalFocus}
      >
        {({ payload }) => (
          <>
            <header className="portal-dialog-header">
              <DialogTitle>Add request</DialogTitle>
              <DialogDescription>
                Added as New. No chart is created and no email is sent.
              </DialogDescription>
            </header>
            <StaffRequestForm
              idempotencyKey={idempotencyKey}
              permalink={permalink}
              onCreated={(requestId) => {
                controller.close();
                onCreated(requestId);
              }}
              onCreatedToastLeave={clearLanded}
              handleRef={form}
              prefill={payload}
            />
          </>
        )}
      </PortalDialogContent>
    </Dialog>
  );
}
