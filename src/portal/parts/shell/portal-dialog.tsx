"use client";

import { cn } from "cn";
import { useState } from "react";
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
  const [error, setError] = useState<string | null>(null);
  return (
    <AlertDialog
      controller={confirm.controller}
      onOpenChange={(open) => {
        if (!open) setError(null);
      }}
    >
      <PortalQuestionContent<Question>>
        {({ payload }) => (
          <div data-testid={payload?.testId}>
            <div className="portal-confirm-dialog-body">
              <div className="portal-confirm-dialog-heading">
                <AlertDialogTitle className="portal-confirm-dialog-title">
                  {payload?.title}
                </AlertDialogTitle>
                {payload?.action === undefined ? null : (
                  <AlertDialogClose className="portal-confirm-dialog-close">Close</AlertDialogClose>
                )}
              </div>
              <AlertDialogDescription>{payload?.description}</AlertDialogDescription>
              {error === null ? null : (
                <p role="alert" className="settings-notice">
                  {error}
                </p>
              )}
            </div>
            <div className="portal-confirm-dialog-actions">
              <AlertDialogClose data-initial-focus render={<Button />}>
                {payload?.keepLabel}
              </AlertDialogClose>
              <AlertDialogClose
                value="confirm"
                data-action="confirm"
                action={
                  payload?.action === undefined
                    ? undefined
                    : async () => {
                        setError(null);
                        let refusal: string | null;
                        try {
                          refusal = await payload.action!();
                        } catch {
                          refusal = payload.failure ?? "That didn't go through. Try again.";
                        }
                        if (refusal === null) return;
                        setError(refusal);
                        throw new Error(refusal);
                      }
                }
                className="portal-confirm-dialog-destructive min-h-11 data-disabled:opacity-60 data-pending:opacity-60"
              >
                {({ pending }) =>
                  pending ? (payload?.busyLabel ?? "Working…") : payload?.confirmLabel
                }
              </AlertDialogClose>
            </div>
          </div>
        )}
      </PortalQuestionContent>
    </AlertDialog>
  );
}
