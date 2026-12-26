"use client";

import Link from "next/link";
import { useState } from "react";

import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/design/ui/field";
import {
  Select,
  SelectContent,
  SelectOptions,
  SelectTrigger,
  SelectValue,
} from "@/design/ui/select";
import type {
  SettingsLocation,
  SettingsProvider,
} from "@/domains/scheduling/contract/settings-contracts";
import { hoursByDays, placeName, settingsFailureMessage } from "@/domains/scheduling/hours";
import { dayHref } from "@/portal/parts/shell/schedule-links";
import { RetireDialog } from "@/portal/screens/settings/shared/retire-dialog";
import {
  SettingsError,
  SettingsSheet,
  SheetActions,
  TextField,
} from "@/portal/screens/settings/shared/settings-dialog";
import { useLeaveAddress } from "@/portal/screens/settings/shared/settings-hooks";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { officeWeek } from "./providers-model";

/* Provider modal dialogs (issue #352): adding a provider, editing their name
   and credentials, and retiring them (or showing bookings in the way). */

export function AddProviderDialog({
  locations,
  send,
}: Readonly<{
  locations: readonly SettingsLocation[];
  send: SettingsSend;
}>) {
  const leave = useLeaveAddress("add");
  const [name, setName] = useState("");
  const [credentials, setCredentials] = useState("");
  const [locationId, setLocationId] = useState(() => locations.at(0)?.id ?? "");
  const [pending, setPending] = useState(false);
  const location = locations.find((place) => place.id === locationId);
  const week = officeWeek(location);
  const valid = name.trim() !== "" && location !== undefined;
  const places = locations.map((place) => ({ value: place.id, label: placeName(place) }));

  async function add() {
    if (!valid) return;
    setPending(true);
    try {
      const outcome = await send({
        kind: "add_provider",
        name: name.trim(),
        credentials: credentials.trim() === "" ? null : credentials.trim(),
        hours: week,
      });
      if (outcome.ok) leave({ provider: outcome.id });
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsSheet
      title="Add provider"
      testId="add-provider-dialog"
      busy={pending}
      onClose={() => {
        leave();
      }}
      onSubmit={() => {
        void add();
      }}
      footer={
        <SheetActions
          busy={pending}
          valid={valid}
          submitLabel={pending ? "Adding…" : "Add provider"}
          onCancel={() => {
            leave();
          }}
        />
      }
    >
      <FieldGroup>
        <TextField
          id="provider-name-input"
          label="Name"
          data-initial-focus
          required
          maxLength={120}
          autoComplete="off"
          placeholder="Dr. Jane Rivera"
          value={name}
          onChange={setName}
        />
        <TextField
          id="provider-credentials-input"
          label="Credentials"
          maxLength={120}
          autoComplete="off"
          placeholder="MD, Gastroenterology"
          value={credentials}
          onChange={setCredentials}
        />
        <Field>
          <FieldLabel htmlFor="provider-location-input">Works at</FieldLabel>
          <Select
            items={places}
            value={locationId}
            onValueChange={(next) => {
              if (next !== null) setLocationId(next);
            }}
          >
            <SelectTrigger id="provider-location-input" aria-describedby="provider-location-hours">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectOptions items={places} />
            </SelectContent>
          </Select>
          <FieldDescription id="provider-location-hours">
            {week.length === 0
              ? "That office has no weekday hours, so they start with none."
              : `Starts on ${location === undefined ? "the office" : placeName(location)}'s office hours: ${hoursByDays(week, ", ")}`}
          </FieldDescription>
        </Field>
      </FieldGroup>
    </SettingsSheet>
  );
}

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
        <TextField
          id="provider-profile-name"
          label="Name"
          data-initial-focus
          required
          maxLength={120}
          autoComplete="off"
          error={valid ? null : "Enter their name as patients see it."}
          value={name}
          onChange={setName}
        />
        <TextField
          id="provider-profile-credentials"
          label="Credentials"
          maxLength={120}
          autoComplete="off"
          placeholder="MD, Gastroenterology"
          value={credentials}
          onChange={setCredentials}
        />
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
