"use client";

import { cn } from "cn";
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Check } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { Dialog, DialogClose, DialogDescription, DialogTitle } from "@/design/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import { Toggle, ToggleGroup } from "@/design/ui/toggle-group";
import type {
  SettingsCommandOutcome,
  SettingsConflict,
} from "@/domains/scheduling/contract/settings-contracts";
import { settingsFailureMessage } from "@/domains/scheduling/hours";
import { PortalDialogContent } from "@/portal/parts/shell/portal-dialog";

import { ConflictList } from "./needs-new-time";
import { useSubmitGuard } from "./settings-hooks";
import { appointmentCount } from "./settings-model";

/* Settings window modals and form controls: unified `EditorSheet` (glass or plain paper),
   `RetireDialog`, inline notice (`SettingsError`), labeled `TextField`, and `PillToggleGroup`. */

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

interface ModalFrameProps {
  readonly testId: string;
  readonly className?: string | undefined;
  readonly glass?: boolean;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}

function ModalFrame({
  testId,
  className,
  glass = true,
  busy,
  onClose,
  onSubmit,
  children,
}: ModalFrameProps) {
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

/** Unified Settings modal form: frosted glass sheet (default) or plain paper (`glass={false}`). */
export function EditorSheet({
  title,
  lead,
  valid = true,
  glass = true,
  submitLabel,
  busyLabel = "Saving…",
  onSubmit,
  onBack,
  children,
  ...modal
}: Omit<ModalFrameProps, "busy" | "onSubmit" | "children"> &
  Readonly<{
    title: ReactNode;
    lead?: ReactNode;
    valid?: boolean;
    submitLabel: string;
    busyLabel?: string;
    onSubmit: () => Promise<void>;
    onBack?: (() => void) | undefined;
    children: ReactNode | ((busy: boolean) => ReactNode);
  }>) {
  const { busy, submit } = useSubmitGuard(valid, onSubmit);
  const body = typeof children === "function" ? children(busy) : children;

  return (
    <ModalFrame {...modal} glass={glass} busy={busy} onSubmit={submit}>
      {glass ? (
        <>
          <header className="wgi-glass-sheet-header">
            <DialogTitle>{title}</DialogTitle>
          </header>
          <div className="wgi-glass-well wgi-settings">{body}</div>
        </>
      ) : (
        <div className="portal-confirm-dialog-body">
          <div className="portal-confirm-dialog-heading">
            <div>
              <DialogTitle className="portal-confirm-dialog-title">{title}</DialogTitle>
              {lead === undefined ? null : (
                <DialogDescription className="mt-1 text-[0.875rem] leading-5 text-wgi-muted">
                  {lead}
                </DialogDescription>
              )}
            </div>
            <DialogClose disabled={busy} className="portal-confirm-dialog-close">
              Close
            </DialogClose>
          </div>
          {body}
        </div>
      )}
      <div className={cn("portal-confirm-dialog-actions", glass && "wgi-glass-footer")}>
        {onBack === undefined ? (
          <DialogClose
            data-glass={glass ? "secondary" : undefined}
            disabled={busy}
            render={<Button variant="outline" />}
          >
            Cancel
          </DialogClose>
        ) : (
          <Button
            variant="outline"
            data-glass={glass ? "secondary" : undefined}
            disabled={busy}
            onClick={onBack}
          >
            Back
          </Button>
        )}
        <Button
          type="submit"
          data-glass={glass ? "primary" : undefined}
          disabled={!valid || busy}
          aria-busy={busy || undefined}
        >
          {busy ? busyLabel : submitLabel}
        </Button>
      </div>
    </ModalFrame>
  );
}

const BOOKED = {
  provider: { where: "with them", another: "another provider" },
  office: { where: "there", another: "another office" },
} as const;

/** Retires a provider or office; if bookings remain, switches to listing them so staff can move them. */
export function RetireDialog({
  what,
  name,
  retire,
  onClose,
  blockedLink,
  children,
}: Readonly<{
  what: keyof typeof BOOKED;
  name: string;
  retire: () => Promise<SettingsCommandOutcome>;
  onClose: () => void;
  blockedLink?: (conflicts: readonly SettingsConflict[]) => ReactNode;
  children: ReactNode;
}>) {
  const [blocked, setBlocked] = useState<readonly SettingsConflict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { where, another } = BOOKED[what];
  const them = blocked?.length === 1 ? "it" : "them";

  async function run() {
    setPending(true);
    setError(null);
    try {
      const outcome = await retire();
      if (outcome.ok) onClose();
      else if (outcome.code === "schedule_in_use" && outcome.conflicts !== undefined)
        setBlocked(outcome.conflicts);
      else setError(settingsFailureMessage(outcome.code));
    } finally {
      setPending(false);
    }
  }

  return (
    <ModalFrame
      testId={`retire-${what}-dialog`}
      busy={pending}
      onClose={onClose}
      onSubmit={() => {
        if (blocked === null) void run();
      }}
    >
      <header className="wgi-glass-sheet-header">
        <DialogTitle>
          {blocked === null ? `Retire ${name}?` : `${name} still has bookings`}
        </DialogTitle>
      </header>
      <div className="wgi-glass-well wgi-settings">
        <div className="flex flex-col gap-3">
          <p className="text-[0.875rem] leading-5 text-(--wgi-name-ink)">
            {blocked === null ? (
              children
            ) : (
              <>
                {appointmentCount(blocked.length)} {blocked.length === 1 ? "is" : "are"} still
                booked {where}. Move {them} to {another} or cancel {them}, then retire {name}.
              </>
            )}
          </p>
          {blocked === null ? (
            <SettingsError message={error} />
          ) : (
            <>
              <ConflictList conflicts={blocked} />
              {blockedLink?.(blocked)}
            </>
          )}
        </div>
      </div>
      <div className="portal-confirm-dialog-actions wgi-glass-footer">
        {blocked === null ? (
          <>
            <DialogClose
              data-glass="secondary"
              data-initial-focus
              disabled={pending}
              render={<Button variant="outline" />}
            >
              Keep {name}
            </DialogClose>
            <PlainButton
              type="submit"
              disabled={pending}
              className="portal-confirm-dialog-destructive min-h-11 disabled:opacity-60"
            >
              {pending ? "Retiring…" : "Retire"}
            </PlainButton>
          </>
        ) : (
          <DialogClose key="done" autoFocus data-glass="primary" render={<Button />}>
            Done
          </DialogClose>
        )}
      </div>
    </ModalFrame>
  );
}
