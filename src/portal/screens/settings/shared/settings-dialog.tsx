"use client";

import { cn } from "cn";
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Check } from "@/design/icons";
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
import { Toggle, ToggleGroup } from "@/design/ui/toggle-group";
import { PortalDialogContent, PortalQuestionContent } from "@/portal/parts/shell/portal-dialog";

import { useSubmitGuard } from "./settings-hooks";

/* Settings window modals and form controls: plain modals (`FormDialog`,
   `ConfirmDialog`), glass sheets (`SettingsSheet`, `EditorSheet`), inline
   notice (`SettingsError`), and labeled text inputs (`TextField`, `EmailField`). */

/** What went wrong with a change, said beside it. */
export function SettingsError({ message }: Readonly<{ message: string | null }>) {
  return message === null ? null : (
    <p role="alert" className="settings-notice">
      {message}
    </p>
  );
}

type TextFieldProps = Readonly<
  Omit<ComponentProps<typeof Input>, "onChange"> & {
    label: ReactNode;
    error?: string | null;
    invalid?: boolean;
    description?: ReactNode;
    onChange: (value: string) => void;
  }
>;

/** A labeled line of text in a Settings dialog. */
export function TextField({
  label,
  error = null,
  invalid = error !== null,
  description,
  onChange,
  ...input
}: TextFieldProps) {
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

/** Multi-select pill toggles with checkmarks. */
export function PillToggleGroup({
  items,
  value,
  disabled = false,
  ariaLabelledBy,
  onChange,
}: Readonly<{
  items: readonly Readonly<{
    readonly id: string;
    readonly name: string;
    readonly retired?: boolean;
  }>[];
  value: readonly string[];
  disabled?: boolean;
  ariaLabelledBy?: string;
  onChange: (next: readonly string[]) => void;
}>) {
  return (
    <ToggleGroup
      multiple
      value={[...value]}
      disabled={disabled}
      aria-labelledby={ariaLabelledBy}
      className="flex-wrap"
      onValueChange={onChange}
    >
      {items.map((item) => (
        <Toggle
          key={item.id}
          value={item.id}
          className={cn("settings-type-pill", item.retired === true && "is-retired")}
        >
          <Check aria-hidden="true" className="settings-type-pill-check size-3.5" />
          {item.name}
        </Toggle>
      ))}
    </ToggleGroup>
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
  busyLabel,
  onSubmit,
  children,
  ...modal
}: Omit<ModalFormProps, "busy" | "onSubmit" | "children"> &
  Readonly<{
    title: string;
    lead: ReactNode;
    submitLabel: string;
    busyLabel: string;
    onSubmit: () => Promise<void>;
    children: (busy: boolean) => ReactNode;
  }>) {
  const { busy, submit } = useSubmitGuard(true, onSubmit);
  return (
    <ModalForm {...modal} busy={busy} onSubmit={submit}>
      <div className="portal-confirm-dialog-body">
        <div className="portal-confirm-dialog-heading">
          <div>
            <DialogTitle className="portal-confirm-dialog-title">{title}</DialogTitle>
            <DialogDescription className="mt-1 text-[0.875rem] leading-5 text-wgi-muted">
              {lead}
            </DialogDescription>
          </div>
          <DialogClose disabled={busy} className="portal-confirm-dialog-close">
            Close
          </DialogClose>
        </div>
        {children(busy)}
      </div>
      <div className="portal-confirm-dialog-actions">
        <DialogClose disabled={busy} render={<Button variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={busy}>
          {busy ? busyLabel : submitLabel}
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
    onBack?: (() => void) | undefined;
  }>) {
  const { busy, submit } = useSubmitGuard(valid, onSubmit);

  return (
    <SettingsSheet
      {...sheet}
      busy={busy}
      onSubmit={submit}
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
