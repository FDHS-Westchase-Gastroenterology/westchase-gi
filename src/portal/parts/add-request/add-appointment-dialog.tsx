"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Button } from "@/design/ui/button";
import { createDialogController } from "@/design/ui/controllers";
import type { DialogController, DialogFinalFocus } from "@/design/ui/controllers";
import { Dialog, DialogDescription, DialogTitle, DialogTrigger } from "@/design/ui/dialog";
import type { StaffRequestDraft } from "@/domains/requests/contract/intake";
import { PortalDialogContent } from "@/portal/parts/shell/portal-dialog";

import { clearLanded, markLanded } from "./landed-request";
import { DISCARDED, StaffRequestForm } from "./staff-request-form";
import type { StaffRequestFormHandle } from "./staff-request-form";

/** What the form opens with when the Schedule's search starts it (issue #356): the name, or the number, that was typed. */
export type StaffRequestPrefill = Readonly<Partial<Pick<StaffRequestDraft, "name" | "phone">>>;

/* Adding a walk-in or a phoned-in request used to cost two navigations: out to
   a page and back again. Coming to the portal is already an interruption to the
   day, and going pages deeper compounds it, so the form opens over the line the
   way Print requests does and closes back onto it.

   The form is mounted on open and unmounted on close, so a dismissed draft
   never survives to surprise the next person who opens it. The result is the
   form's toast: the dialog only closes, marks the new row as landed
   (landed-request.ts) and refreshes the line under it. Home's filter is
   never touched; when it hides the new row, the toast is the confirmation.

   The sheet is Home's glass (portal-workbench.css "Glass sheets"). Cancel and Escape
   are its ways out, so it has no Close button. Each asks the form first,
   however often it is pressed, because closing would drop the draft.

   The dialog itself is AddRequestDialog, opened through a controller: Home's
   button opens it empty, and the Schedule's search (issue #356) opens it
   with the name or the number that found nobody. */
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
        glass
        className="portal-add-appointment"
        data-testid="add-appointment-dialog"
        finalFocus={finalFocus}
      >
        {({ payload }) => (
          <>
            <header className="wgi-glass-sheet-header">
              <DialogTitle>Add request</DialogTitle>
              <DialogDescription>
                It joins the line under New. No chart is created and no email is sent.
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

const EMPTY: StaffRequestPrefill = {};

/** Home's Add request button and the dialog it opens. */
export function AddAppointmentDialog({
  idempotencyKey,
}: Readonly<{
  /** Server-generated per page render, so a double submit cannot duplicate work. */
  idempotencyKey: string;
}>) {
  const [dialog] = useState(() => createDialogController<StaffRequestPrefill>());
  const router = useRouter();

  return (
    <>
      <DialogTrigger
        controller={dialog}
        payload={EMPTY}
        data-testid="home-add-patient-request"
        render={<Button variant="outline" className="wgi-cmd wgi-cmd-primary" />}
      >
        Add request…
      </DialogTrigger>
      <AddRequestDialog
        idempotencyKey={idempotencyKey}
        permalink="/admin"
        controller={dialog}
        onCreated={(requestId) => {
          markLanded(requestId);
          router.refresh();
        }}
      />
    </>
  );
}
