"use client";

import { cn } from "cn";
import type { ReactNode, RefObject } from "react";

import { keepTabInDialog, showModalWithInitialFocus } from "@/design/dialog-focus";
import { Button } from "@/design/ui/button";

/* One sheet for the Settings window's modal edits: the glass sheet the type
   editor wears (portal-workbench.css "wgi-glass-sheet"), on the native
   <dialog> the overlays grammar keeps for modals. A title, the fields on the
   solid well, and the footer's actions. It opens with focus on the control
   marked `data-initial-focus`, keeps Tab inside, and Escape asks `onClose`
   unless the sheet is busy. A keyboard open or close skips the rise; a pointer
   one plays it. */

export function SettingsSheet({
  title,
  testId,
  className,
  busy,
  onClose,
  onSubmit,
  footer,
  children,
  dialogRef,
}: Readonly<{
  title: ReactNode;
  testId: string;
  className?: string;
  /** While a save is under way, Escape and Cancel wait. */
  busy: boolean;
  onClose: () => void;
  /** The sheet is a form; Enter in a field submits it. */
  onSubmit: () => void;
  footer: ReactNode;
  children: ReactNode;
  /** For a Select inside the sheet, whose list must render in the sheet's top layer. */
  dialogRef?: RefObject<HTMLDialogElement | null>;
}>) {
  const titleId = `${testId}-title`;
  return (
    <dialog
      ref={(dialog) => {
        if (dialogRef !== undefined) dialogRef.current = dialog;
        if (dialog !== null && !dialog.open) {
          dialog.toggleAttribute(
            "data-instant",
            document.activeElement?.matches(":focus-visible") === true,
          );
          showModalWithInitialFocus(dialog);
        }
      }}
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid={testId}
      className={cn("portal-confirm-dialog wgi-glass-sheet", className)}
      onKeyDown={keepTabInDialog}
      onPointerDownCapture={(event) => {
        event.currentTarget.toggleAttribute("data-instant", false);
      }}
      onKeyDownCapture={(event) => {
        event.currentTarget.toggleAttribute("data-instant", true);
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.currentTarget.toggleAttribute("data-instant", true);
        if (!busy) onClose();
      }}
    >
      {/* React resets a form after its action, and the time selects would read midnight while
          the save is under way. */}
      {/* react-doctor-disable-next-line react-doctor/no-prevent-default -- a form action would reset the fields while the save is under way */}
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <header className="wgi-glass-sheet-header">
          <h2 id={titleId}>{title}</h2>
        </header>
        <div className="wgi-glass-well wgi-settings">{children}</div>
        <div className="portal-confirm-dialog-actions wgi-glass-footer">{footer}</div>
      </form>
    </dialog>
  );
}

/** The footer most sheets end with: the way out, then the save that submits the form. */
export function SheetActions({
  busy,
  valid = true,
  submitLabel,
  cancelLabel = "Cancel",
  onCancel,
}: Readonly<{
  busy: boolean;
  valid?: boolean;
  submitLabel: string;
  cancelLabel?: string;
  onCancel: () => void;
}>) {
  return (
    <>
      <Button
        type="button"
        variant="outline"
        data-glass="secondary"
        disabled={busy}
        onClick={onCancel}
      >
        {cancelLabel}
      </Button>
      <Button type="submit" data-glass="primary" disabled={!valid || busy}>
        {submitLabel}
      </Button>
    </>
  );
}
