"use client";

import type { SettingsType } from "@/domains/scheduling/contract/settings-contracts";
import { ConfirmDialog } from "@/portal/screens/settings/shared/settings-dialog";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

/* Delete an appointment type (issue #352). Only a type no appointment has
   used can be deleted — one that has been used is turned off instead, so
   its appointments keep their type — and a delete has no Undo, so it asks
   first, Cancel focused. */

export function DeleteTypeDialog({
  type,
  send,
  onClose,
}: Readonly<{
  type: SettingsType;
  send: SettingsSend;
  onClose: () => void;
}>) {
  async function remove() {
    const outcome = await send({
      kind: "delete_appointment_type",
      id: type.id,
      expectedVersion: type.version,
    });
    if (outcome.ok) onClose();
    return null;
  }

  return (
    <ConfirmDialog
      testId="delete-type-dialog"
      title={`Delete ${type.name}?`}
      keepLabel="Cancel"
      confirmLabel="Delete type"
      busyLabel="Deleting…"
      failure="That didn't go through. Try again."
      confirm={remove}
      onClose={onClose}
    >
      No appointment has used it. Staff will no longer see it when booking, and this can&apos;t be
      undone.
    </ConfirmDialog>
  );
}
