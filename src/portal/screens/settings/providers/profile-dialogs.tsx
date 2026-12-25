"use client";

import Link from "next/link";
import { useState } from "react";

import { Field, FieldError, FieldGroup, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import type { SettingsProvider } from "@/domains/scheduling/contract/settings-contracts";
import { settingsFailureMessage } from "@/domains/scheduling/hours";
import { dayHref } from "@/portal/parts/shell/schedule-links";
import { RetireDialog } from "@/portal/screens/settings/shared/retire-dialog";
import { SettingsError } from "@/portal/screens/settings/shared/settings-error";
import { SettingsSheet, SheetActions } from "@/portal/screens/settings/shared/settings-sheet";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

/* A provider's name and credentials, and retiring them (issue #352). Both
   open from the ••• menu beside the provider's name. Retiring takes them
   off the schedule and out of booking, keeping their hours, time off and
   types for a restore; while appointments are still booked with them it
   lists those instead, each linked to its day. */

export function ProfileDialog({
  provider,
  send,
  onClose,
}: Readonly<{
  provider: SettingsProvider;
  send: SettingsSend;
  onClose: () => void;
}>) {
  const [name, setName] = useState(provider.name);
  const [credentials, setCredentials] = useState(provider.credentials ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const valid = name.trim() !== "";

  async function save() {
    if (!valid) return;
    setPending(true);
    setError(null);
    const command = {
      kind: "set_provider_profile",
      id: provider.id,
      expectedVersion: provider.profileVersion,
      bookable: provider.bookable,
    } as const;
    try {
      const outcome = await send(
        {
          ...command,
          name: name.trim(),
          credentials: credentials.trim() === "" ? null : credentials.trim(),
        },
        {
          quiet: true,
          undo: {
            headline: `${name.trim()} saved`,
            detail: null,
            inverse: { ...command, name: provider.name, credentials: provider.credentials },
          },
        },
      );
      if (outcome.ok) onClose();
      else setError(settingsFailureMessage(outcome.code));
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsSheet
      title="Name and credentials"
      testId="provider-profile-dialog"
      busy={pending}
      onClose={onClose}
      onSubmit={() => {
        void save();
      }}
      footer={
        <SheetActions
          busy={pending}
          valid={valid}
          submitLabel={pending ? "Saving…" : "Save"}
          onCancel={onClose}
        />
      }
    >
      <FieldGroup>
        <Field data-invalid={!valid || undefined}>
          <FieldLabel htmlFor="provider-profile-name">Name</FieldLabel>
          <Input
            id="provider-profile-name"
            data-initial-focus
            required
            maxLength={120}
            autoComplete="off"
            aria-invalid={!valid}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {valid ? null : <FieldError>Enter their name as patients see it.</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor="provider-profile-credentials">Credentials</FieldLabel>
          <Input
            id="provider-profile-credentials"
            maxLength={120}
            autoComplete="off"
            placeholder="MD, Gastroenterology"
            value={credentials}
            onChange={(event) => {
              setCredentials(event.target.value);
            }}
          />
        </Field>
        <SettingsError message={error} />
      </FieldGroup>
    </SettingsSheet>
  );
}

export function RetireProviderDialog({
  provider,
  send,
  onClose,
}: Readonly<{
  provider: SettingsProvider;
  send: SettingsSend;
  onClose: () => void;
}>) {
  async function retire() {
    const command = { id: provider.id, expectedVersion: provider.profileVersion } as const;
    return send(
      { ...command, kind: "retire_provider" },
      {
        quiet: true,
        undo: {
          headline: `${provider.name} is retired`,
          detail: null,
          inverse: { ...command, kind: "restore_provider" },
        },
      },
    );
  }

  return (
    <RetireDialog
      what="provider"
      name={provider.name}
      retire={retire}
      onClose={onClose}
      blockedLink={(conflicts) => (
        <Link
          href={dayHref(conflicts[0]?.date ?? null)}
          className="settings-text-command self-start"
        >
          Open the first day on the schedule
        </Link>
      )}
    >
      They leave the schedule and can&apos;t be booked. Their hours, time off and appointment types
      are kept, so they can be restored.
    </RetireDialog>
  );
}
