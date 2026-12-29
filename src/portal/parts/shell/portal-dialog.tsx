"use client";

import { cn } from "cn";
import type { ComponentProps } from "react";

import { Button } from "@/design/ui/button";
import { confirm } from "@/design/ui/confirm";
import type { Question } from "@/design/ui/confirm";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  DialogBackdrop,
  DialogContent,
} from "@/design/ui/dialog";

/* The portal's one dialog on the kit's dialogs (portal-workbench.css): the
   dim, and the paper that rises over it. */

const DIM = "portal-dialog-backdrop";

/** A dialog's dim and its paper; a `sheet` is wide enough for a form or a list. */
export function PortalDialogContent<Payload = unknown>({
  className,
  sheet = false,
  ...props
}: Omit<ComponentProps<typeof DialogContent<Payload>>, "className"> & {
  className?: string | undefined;
  sheet?: boolean;
}) {
  return (
    <>
      <DialogBackdrop className={DIM} />
      <DialogContent<Payload>
        className={cn("portal-confirm-dialog", sheet && "portal-dialog-sheet", className)}
        {...props}
      />
    </>
  );
}

/** The dim and the paper of a question; focus starts on the way out. */
export function PortalQuestionContent<Payload = unknown>(
  props: Omit<
    ComponentProps<typeof AlertDialogContent<Payload>>,
    "className" | "initialFocus" | "render"
  >,
) {
  return (
    <>
      <AlertDialogBackdrop className={DIM} />
      <AlertDialogContent<Payload>
        initialFocus="[data-initial-focus]"
        className="portal-confirm-dialog"
        {...props}
      />
    </>
  );
}

/** The one place the portal's `confirm()` questions appear. Mounted once, in the portal layout. */
export function PortalQuestions() {
  return (
    <AlertDialog controller={confirm.controller}>
      <PortalQuestionContent<Question>>
        {({ payload }) => (
          <>
            <div className="portal-dialog-header" data-testid={payload?.testId}>
              <AlertDialogTitle>{payload?.title}</AlertDialogTitle>
              <AlertDialogDescription>{payload?.description}</AlertDialogDescription>
            </div>
            <div className="portal-dialog-footer">
              <AlertDialogClose data-initial-focus render={<Button variant="outline" />}>
                {payload?.keepLabel}
              </AlertDialogClose>
              <AlertDialogClose value="confirm" className="portal-confirm-dialog-destructive">
                {payload?.confirmLabel}
              </AlertDialogClose>
            </div>
          </>
        )}
      </PortalQuestionContent>
    </AlertDialog>
  );
}
