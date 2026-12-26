"use client";

import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/design/ui/button";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogTitle,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogTitle,
} from "@/design/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import { PortalDialogContent, PortalQuestionContent } from "@/portal/parts/shell/portal-dialog";

/* Settings window modals and form controls: plain modals (`FormDialog`,
   `ConfirmDialog`), glass sheets (`SettingsSheet`, `SheetActions`), inline
   notice (`SettingsError`), and labeled text inputs (`TextField`).

   A screen mounts one to open it. Closed by its own buttons or Escape it
   animates away first and then says so through `onClose`, which unmounts
   it; focus opens on the control that carries `data-initial-focus`. */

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
  busy,
  onClose,
  glass = false,
  children,
}: Readonly<{
  testId: string;
  className?: string | undefined;
  busy: boolean;
  onClose: () => void;
  glass?: boolean;
  children: ReactNode;
}>) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      dismissible={!busy}
      closeOnOutsidePress={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(settled) => {
        if (!settled) onClose();
      }}
    >
      <PortalDialogContent
        glass={glass}
        data-testid={testId}
        className={className}
        initialFocus="[data-initial-focus]"
      >
        {children}
      </PortalDialogContent>
    </Dialog>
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
    <ModalDialog testId={testId} busy={busy} onClose={onClose}>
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
              <DialogTitle className="portal-confirm-dialog-title">{title}</DialogTitle>
              <DialogDescription className="settings-dialog-lead">{lead}</DialogDescription>
            </div>
            <DialogClose disabled={busy} className="portal-confirm-dialog-close">
              Close
            </DialogClose>
          </div>
          {children}
        </div>
        <div className="portal-confirm-dialog-actions">
          <DialogClose disabled={busy} render={<Button variant="outline" />}>
            Cancel
          </DialogClose>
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
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /* A refusal keeps the question open, with the reason beside it. */
  async function run() {
    setError(null);
    let refusal: string | null;
    try {
      refusal = await confirm();
    } catch {
      refusal = failure;
    }
    if (refusal === null) return;
    setError(refusal);
    throw new Error(refusal);
  }

  return (
    <AlertDialog
      open={open}
      pendingAnnouncement={busyLabel}
      onOpenChange={setOpen}
      onOpenChangeComplete={(settled) => {
        if (!settled) onClose();
      }}
    >
      <PortalQuestionContent data-testid={testId}>
        <div className="portal-confirm-dialog-body">
          <div className="portal-confirm-dialog-heading">
            <AlertDialogTitle className="portal-confirm-dialog-title">{title}</AlertDialogTitle>
            <AlertDialogClose className="portal-confirm-dialog-close">Close</AlertDialogClose>
          </div>
          <AlertDialogDescription>{children}</AlertDialogDescription>
          <SettingsError message={error} />
        </div>
        <div className="portal-confirm-dialog-actions">
          <AlertDialogClose data-initial-focus render={<Button />}>
            {keepLabel}
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            action={run}
            data-action="confirm"
            className="portal-confirm-dialog-destructive min-h-11 data-disabled:opacity-60 data-pending:opacity-60"
          >
            {({ pending }) => (pending ? busyLabel : confirmLabel)}
          </AlertDialogClose>
        </div>
      </PortalQuestionContent>
    </AlertDialog>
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
}: Readonly<{
  title: ReactNode;
  testId: string;
  className?: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: () => void;
  footer: ReactNode;
  children: ReactNode;
}>) {
  return (
    <ModalDialog testId={testId} className={className} busy={busy} onClose={onClose} glass>
      {/* react-doctor-disable-next-line react-doctor/no-prevent-default -- a form action would reset the fields while the save is under way */}
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <header className="wgi-glass-sheet-header">
          <DialogTitle>{title}</DialogTitle>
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
  onBack,
}: Readonly<{
  busy: boolean;
  valid?: boolean;
  submitLabel: string;
  /** Set on a second step: goes back to the first, where Cancel would close the sheet. */
  onBack?: (() => void) | undefined;
}>) {
  return (
    <>
      {onBack === undefined ? (
        <DialogClose data-glass="secondary" disabled={busy} render={<Button variant="outline" />}>
          Cancel
        </DialogClose>
      ) : (
        <Button variant="outline" data-glass="secondary" disabled={busy} onClick={onBack}>
          Back
        </Button>
      )}
      <Button type="submit" data-glass="primary" disabled={!valid || busy}>
        {submitLabel}
      </Button>
    </>
  );
}
