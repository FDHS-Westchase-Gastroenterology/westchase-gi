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

/* The portal's one modal grammar on the kit's dialogs (portal-workbench.css):
   the dim, and the paper or glass that rises over it. */

const DIM = "portal-dialog-backdrop";

/** A dialog's dim and its paper; `glass` is the frosted sheet with the lighter dim. */
export function PortalDialogContent<Payload = unknown>({
  className,
  glass = false,
  ...props
}: Omit<ComponentProps<typeof DialogContent<Payload>>, "className"> & {
  className?: string | undefined;
  glass?: boolean;
}) {
  return (
    <>
      <DialogBackdrop className={cn(DIM, glass && "wgi-glass-backdrop")} />
      <DialogContent<Payload>
        className={cn("portal-confirm-dialog", glass && "wgi-glass-sheet", className)}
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
            <div className="portal-confirm-dialog-body" data-testid={payload?.testId}>
              <AlertDialogTitle className="portal-confirm-dialog-title">
                {payload?.title}
              </AlertDialogTitle>
              <AlertDialogDescription>{payload?.description}</AlertDialogDescription>
            </div>
            <div className="portal-confirm-dialog-actions">
              <AlertDialogClose data-initial-focus render={<Button />}>
                {payload?.keepLabel}
              </AlertDialogClose>
              <AlertDialogClose
                value="confirm"
                className="portal-confirm-dialog-destructive min-h-11"
              >
                {payload?.confirmLabel}
              </AlertDialogClose>
            </div>
          </>
        )}
      </PortalQuestionContent>
    </AlertDialog>
  );
}
