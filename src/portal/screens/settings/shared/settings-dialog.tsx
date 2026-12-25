"use client";

import { useState } from "react";
import type { ReactNode } from "react";

import { keepTabInDialog, showModalWithInitialFocus } from "@/design/dialog-focus";
import { Button } from "@/design/ui/button";

import { SettingsError } from "./settings-error";

/* The Settings window's plain modals, on the native <dialog> the overlays grammar keeps for
   them: a short form (`FormDialog`), and a question asked before something with no Undo
   (`ConfirmDialog`). Each opens on the control marked `data-initial-focus`, keeps Tab inside,
   and Escape closes it unless it is busy. */

function DialogFrame({
  testId,
  busy,
  onClose,
  children,
}: Readonly<{ testId: string; busy: boolean; onClose: () => void; children: ReactNode }>) {
  return (
    <dialog
      ref={(dialog) => {
        if (dialog !== null && !dialog.open) showModalWithInitialFocus(dialog);
      }}
      aria-modal="true"
      aria-labelledby={`${testId}-title`}
      aria-describedby={`${testId}-copy`}
      data-testid={testId}
      className="portal-confirm-dialog"
      onKeyDown={keepTabInDialog}
      onClickCapture={(event) => {
        event.currentTarget.toggleAttribute("data-instant", event.detail === 0);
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
    <DialogFrame testId={testId} busy={busy} onClose={onClose}>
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
    </DialogFrame>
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
  /** The way out, which the dialog opens on. */
  keepLabel: string;
  confirmLabel: string;
  busyLabel: string;
  /** What to say when `confirm` throws. */
  failure: string;
  /** Does it, and answers with what went wrong, or null. */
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
    <DialogFrame testId={testId} busy={busy} onClose={onClose}>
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
    </DialogFrame>
  );
}
