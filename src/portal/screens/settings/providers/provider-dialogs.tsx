"use client";

import Link from "next/link";
import { useState } from "react";

import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/design/ui/field";
import { OptionSelect } from "@/design/ui/select";
import type {
  SettingsLocation,
  SettingsProvider,
} from "@/domains/scheduling/contract/settings-contracts";
import { hoursByDays, placeName, settingsFailureMessage } from "@/domains/scheduling/hours";
import { dayHref } from "@/portal/parts/shell/schedule-links";
import { RetireDialog } from "@/portal/screens/settings/shared/retire-dialog";
import {
  EditorSheet,
  SettingsError,
  TextField,
} from "@/portal/screens/settings/shared/settings-dialog";
import { useLeaveAddress } from "@/portal/screens/settings/shared/settings-hooks";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { officeWeek } from "./providers-model";

function NameCredentialsFields({
  name,
  credentials,
  namePlaceholder,
  nameError,
  onName,
  onCredentials,
}: Readonly<{
  name: string;
  credentials: string;
  namePlaceholder?: string;
  nameError?: string | null;
  onName: (value: string) => void;
  onCredentials: (value: string) => void;
}>) {
  return (
    <>
      <TextField
        label="Name"
        data-initial-focus
        required
        maxLength={120}
        autoComplete="off"
        placeholder={namePlaceholder}
        error={nameError}
        value={name}
        onChange={onName}
      />
      <TextField
        label="Credentials"
        maxLength={120}
        autoComplete="off"
        placeholder="MD, Gastroenterology"
        value={credentials}
        onChange={onCredentials}
      />
    </>
  );
}

export function AddProviderDialog({
  locations,
  send,
}: Readonly<{ locations: readonly SettingsLocation[]; send: SettingsSend }>) {
  const leave = useLeaveAddress("add");
  const [name, setName] = useState("");
  const [credentials, setCredentials] = useState("");
  const [locationId, setLocationId] = useState(() => locations.at(0)?.id ?? "");
  const location = locations.find((place) => place.id === locationId);
  const week = officeWeek(location);

  return (
    <EditorSheet
      title="Add provider"
      testId="add-provider-dialog"
      valid={name.trim() !== "" && location !== undefined}
      submitLabel="Add provider"
      busyLabel="Adding…"
      onClose={leave}
      onSubmit={async () => {
        const outcome = await send({
          kind: "add_provider",
          name: name.trim(),
          credentials: credentials.trim() === "" ? null : credentials.trim(),
          hours: week,
        });
        if (outcome.ok) leave({ provider: outcome.id });
      }}
    >
      <FieldGroup>
        <NameCredentialsFields
          name={name}
          credentials={credentials}
          namePlaceholder="Dr. Jane Rivera"
          onName={setName}
          onCredentials={setCredentials}
        />
        <Field>
          <FieldLabel>Works at</FieldLabel>
          <OptionSelect
            items={locations.map((place) => ({ value: place.id, label: placeName(place) }))}
            value={locationId}
            onChange={setLocationId}
          />
          <FieldDescription>
            {week.length === 0
              ? "That office has no weekday hours, so they start with none."
              : `Starts on ${location === undefined ? "the office" : placeName(location)}'s office hours: ${hoursByDays(week, ", ")}`}
          </FieldDescription>
        </Field>
      </FieldGroup>
    </EditorSheet>
  );
}

export function ProfileDialog({
  provider,
  send,
  onClose,
}: Readonly<{ provider: SettingsProvider; send: SettingsSend; onClose: () => void }>) {
  const [name, setName] = useState(provider.name);
  const [credentials, setCredentials] = useState(provider.credentials ?? "");
  const [error, setError] = useState<string | null>(null);
  const valid = name.trim() !== "";

  return (
    <EditorSheet
      title="Name and credentials"
      testId="provider-profile-dialog"
      valid={valid}
      submitLabel="Save"
      onClose={onClose}
      onSubmit={async () => {
        setError(null);
        const command = {
          kind: "set_provider_profile",
          id: provider.id,
          expectedVersion: provider.profileVersion,
          bookable: provider.bookable,
        } as const;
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
      }}
    >
      <FieldGroup>
        <NameCredentialsFields
          name={name}
          credentials={credentials}
          nameError={valid ? null : "Enter their name as patients see it."}
          onName={setName}
          onCredentials={setCredentials}
        />
        <SettingsError message={error} />
      </FieldGroup>
    </EditorSheet>
  );
}

export function RetireProviderDialog({
  provider,
  send,
  onClose,
}: Readonly<{ provider: SettingsProvider; send: SettingsSend; onClose: () => void }>) {
  return (
    <RetireDialog
      what="provider"
      name={provider.name}
      retire={async () => {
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
      }}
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
