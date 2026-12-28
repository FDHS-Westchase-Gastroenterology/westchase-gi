"use client";

import { useRef, useState } from "react";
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
   `ConfirmDialog`), glass sheets (`SettingsSheet`, `EditorSheet`), inline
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

/** A labeled line of text in a Settings dialog. An `error` takes the description's place and marks
    the line; `invalid` marks it alone. */
export function TextField({
  label,
  error = null,
  invalid = error !== null,
  description,
  onChange,
  ...input
}: Readonly<
  Omit<ComponentProps<typeof Input>, "onChange"> & {
    label: ReactNode;
    error?: string | null;
    invalid?: boolean;
    description?: ReactNode;
    onChange: (value: string) => void;
  }
>) {
  return (
    <Field invalid={invalid}>
      <FieldLabel>{label}</FieldLabel>
      <Input {...input} onValueChange={onChange} />
      {error !== null ? (
        <FieldError>{error}</FieldError>
      ) : description !== undefined ? (
        <FieldDescription>{description}</FieldDescription>
      ) : null}
    </Field>
  );
}

interface ModalFormProps {
  readonly testId: string;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}

function ModalForm({
  testId,
  className,
  busy,
  onClose,
  onSubmit,
  glass = false,
  children,
}: ModalFormProps & Readonly<{ className?: string | undefined; glass?: boolean }>) {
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
        {/* react-doctor-disable-next-line react-doctor/no-prevent-default -- a form action would reset the fields while the save is under way */}
        <form
          className="contents"
          noValidate={!glass}
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {children}
        </form>
      </PortalDialogContent>
    </Dialog>
  );
}

export function FormDialog({
  title,
  lead,
  submitLabel,
  children,
  ...modal
}: ModalFormProps & Readonly<{ title: string; lead: ReactNode; submitLabel: string }>) {
  const { busy } = modal;
  return (
    <ModalForm {...modal}>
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
    </ModalForm>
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

interface SheetProps extends Omit<ModalFormProps, "busy" | "onSubmit"> {
  readonly title: ReactNode;
  readonly className?: string;
}

export function SettingsSheet({
  title,
  footer,
  children,
  ...modal
}: SheetProps & Readonly<{ busy: boolean; onSubmit: () => void; footer: ReactNode }>) {
  return (
    <ModalForm {...modal} glass>
      <header className="wgi-glass-sheet-header">
        <DialogTitle>{title}</DialogTitle>
      </header>
      <div className="wgi-glass-well wgi-settings">{children}</div>
      <div className="portal-confirm-dialog-actions wgi-glass-footer">{footer}</div>
    </ModalForm>
  );
}

/** A sheet that edits one thing. It is busy until `onSubmit` settles, and stays open either way:
    whoever opened it closes it once the change is saved, or says inside it what was refused. */
export function EditorSheet({
  valid,
  submitLabel,
  busyLabel = "Saving…",
  onSubmit,
  onBack,
  ...sheet
}: SheetProps &
  Readonly<{
    valid: boolean;
    submitLabel: string;
    busyLabel?: string;
    onSubmit: () => Promise<void>;
    /** Set on a second step: goes back to the first, where Cancel would close the sheet. */
    onBack?: (() => void) | undefined;
  }>) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function submit() {
    if (!valid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onSubmit();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <SettingsSheet
      {...sheet}
      busy={busy}
      onSubmit={() => {
        void submit();
      }}
      footer={
        <>
          {onBack === undefined ? (
            <DialogClose
              data-glass="secondary"
              disabled={busy}
              render={<Button variant="outline" />}
            >
              Cancel
            </DialogClose>
          ) : (
            <Button variant="outline" data-glass="secondary" disabled={busy} onClick={onBack}>
              Back
            </Button>
          )}
          <Button
            type="submit"
            data-glass="primary"
            disabled={!valid || busy}
            aria-busy={busy || undefined}
          >
            {busy ? busyLabel : submitLabel}
          </Button>
        </>
      }
    />
  );
}
