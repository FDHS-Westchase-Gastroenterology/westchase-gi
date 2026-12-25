"use client";

import { cn } from "cn";
import { useState } from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";

import { keepTabInDialog, showModalWithInitialFocus } from "@/design/dialog-focus";
import { Button } from "@/design/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";

/* Settings window modals and form controls on native <dialog>: plain modals
   (`FormDialog`, `ConfirmDialog`), glass sheets (`SettingsSheet`,
   `SheetActions`), inline notice (`SettingsError`), and labeled text inputs
   (`TextField`). */

/** What went wrong with a change, said beside it. */
export function SettingsError({ message }: Readonly<{ message: string | null }>) {
  return message === null ? null : (
    <p role="alert" className="settings-notice">
      {message}
    </p>
  );
}

/** A labeled line of text in a Settings dialog. Pass `error` and/or `description` for managed
    `aria-invalid` / `aria-describedby` wiring, or `children` for custom markup beneath the input. */
export function TextField({
  id,
  label,
  error,
  description,
  onChange,
  children,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  ...input
}: Readonly<
  Omit<ComponentProps<typeof Input>, "id" | "onChange" | "children" | "aria-invalid"> & {
    id: string;
    label: ReactNode;
    error?: string | null;
    description?: ReactNode;
    "aria-invalid"?: boolean | undefined;
    onChange: (value: string) => void;
    children?: ReactNode;
  }
>) {
  const hasError = error !== undefined && error !== null;
  const invalid = ariaInvalid ?? (hasError || undefined);
  const describedBy =
    ariaDescribedBy ??
    (hasError ? `${id}-error` : description !== undefined ? `${id}-hint` : undefined);

  return (
    <Field data-invalid={invalid === true || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        {...input}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {hasError ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : description !== undefined ? (
        <FieldDescription id={`${id}-hint`}>{description}</FieldDescription>
      ) : null}
      {children}
    </Field>
  );
}

function ModalDialog({
  testId,
  className,
  describedBy,
  busy,
  onClose,
  dialogRef,
  glass = false,
  children,
}: Readonly<{
  testId: string;
  className?: string;
  describedBy?: string;
  busy: boolean;
  onClose: () => void;
  dialogRef?: RefObject<HTMLDialogElement | null>;
  glass?: boolean;
  children: ReactNode;
}>) {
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
      aria-labelledby={`${testId}-title`}
      aria-describedby={describedBy}
      data-testid={testId}
      className={cn("portal-confirm-dialog", glass && "wgi-glass-sheet", className)}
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
      {children}
    </dialog>
  );
}

function CloseButton({ busy, onClose }: Readonly<{ busy: boolean; onClose: () => void }>) {
  return (
    <button type="button" disabled={busy} className="portal-confirm-dialog-close" onClick={onClose}>
      Close
    </button>
  );
}

export function FormDialog({
  testId,
  title,
  lead,
  busy,
  submitLabel,
  onClose,
  onSubmit,
  children,
}: Readonly<{
  testId: string;
  title: string;
  lead: ReactNode;
  busy: boolean;
  submitLabel: string;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}>) {
  return (
    <ModalDialog testId={testId} describedBy={`${testId}-copy`} busy={busy} onClose={onClose}>
      {/* react-doctor-disable-next-line react-doctor/no-prevent-default -- a form action would reset the fields while the save is under way */}
      <form
        className="contents"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="portal-confirm-dialog-body">
          <div className="portal-confirm-dialog-heading">
            <div>
              <h2 id={`${testId}-title`} className="portal-confirm-dialog-title">
                {title}
              </h2>
              <p id={`${testId}-copy`} className="settings-dialog-lead">
                {lead}
              </p>
            </div>
            <CloseButton busy={busy} onClose={onClose} />
          </div>
          {children}
        </div>
        <div className="portal-confirm-dialog-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}

export function ConfirmDialog({
  testId,
  title,
  keepLabel,
  confirmLabel,
  busyLabel,
  failure,
  confirm,
  onClose,
  children,
}: Readonly<{
  testId: string;
  title: ReactNode;
  keepLabel: string;
  confirmLabel: string;
  busyLabel: string;
  failure: string;
  confirm: () => Promise<string | null>;
  onClose: () => void;
  children: ReactNode;
}>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setError(await confirm());
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog testId={testId} describedBy={`${testId}-copy`} busy={busy} onClose={onClose}>
      <div className="portal-confirm-dialog-body">
        <div className="portal-confirm-dialog-heading">
          <h2 id={`${testId}-title`} className="portal-confirm-dialog-title">
            {title}
          </h2>
          <CloseButton busy={busy} onClose={onClose} />
        </div>
        <p id={`${testId}-copy`}>{children}</p>
        <SettingsError message={error} />
      </div>
      <div className="portal-confirm-dialog-actions">
        <Button type="button" data-initial-focus disabled={busy} onClick={onClose}>
          {keepLabel}
        </Button>
        <button
          type="button"
          data-action="confirm"
          disabled={busy}
          onClick={() => {
            void run();
          }}
          className="portal-confirm-dialog-destructive min-h-11 disabled:opacity-60"
        >
          {busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </ModalDialog>
  );
}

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
  busy: boolean;
  onClose: () => void;
  onSubmit: () => void;
  footer: ReactNode;
  children: ReactNode;
  dialogRef?: RefObject<HTMLDialogElement | null>;
}>) {
  return (
    <ModalDialog
      testId={testId}
      className={className}
      busy={busy}
      onClose={onClose}
      dialogRef={dialogRef}
      glass
    >
      {/* react-doctor-disable-next-line react-doctor/no-prevent-default -- a form action would reset the fields while the save is under way */}
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <header className="wgi-glass-sheet-header">
          <h2 id={`${testId}-title`}>{title}</h2>
        </header>
        <div className="wgi-glass-well wgi-settings">{children}</div>
        <div className="portal-confirm-dialog-actions wgi-glass-footer">{footer}</div>
      </form>
    </ModalDialog>
  );
}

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
