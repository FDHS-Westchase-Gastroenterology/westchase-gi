"use client";

import { useRef, useState } from "react";

import { Check } from "@/design/icons";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/design/ui/field";
import { Input } from "@/design/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/design/ui/select";
import { Textarea } from "@/design/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/design/ui/toggle-group";
import { APPOINTMENT_TYPE_ICONS } from "@/domains/scheduling/contract/commands";
import type { AppointmentTypeIcon } from "@/domains/scheduling/contract/commands";
import type {
  SettingsProvider,
  SettingsType,
} from "@/domains/scheduling/contract/settings-contracts";
import { TypeIcon } from "@/portal/parts/shell/type-icon";
import { SettingsSheet, SheetActions } from "@/portal/screens/settings/shared/settings-sheet";
import { useLeaveAddress } from "@/portal/screens/settings/shared/use-leave-address";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

/* Add or edit an appointment type (issue #352, Figma St3). The header's Add
   type and a row's ••• menu open this modal through the address (?add=1,
   ?type=<id>), so Back closes it. A type is its name, icon, length, the time
   held before and after it, a line on what it is for, and the providers who
   see it when booking. */

const LENGTHS = [10, 15, 20, 30, 40, 45, 60, 75, 90, 120] as const;
const EXTRAS = [0, 5, 10, 15, 20, 30, 45, 60] as const;

type Picker = "length" | "before" | "after";

function withValue(choices: readonly number[], value: number): number[] {
  return choices.some((choice) => choice === value)
    ? [...choices]
    : [...choices, value].toSorted((a, b) => a - b);
}

const ICON_NAMES = {
  "user-plus": "New patient",
  history: "History",
  stethoscope: "Stethoscope",
  "clipboard-check": "Clipboard",
  syringe: "Syringe",
  droplet: "Droplet",
  microscope: "Microscope",
  pill: "Pill",
  activity: "Activity",
  "file-text": "Document",
} as const satisfies Record<AppointmentTypeIcon, string>;

function isIcon(value: string | undefined): value is AppointmentTypeIcon {
  return APPOINTMENT_TYPE_ICONS.some((icon) => icon === value);
}

export function TypeEditorDialog({
  type,
  providers,
  send,
}: Readonly<{
  type: SettingsType | null;
  providers: readonly SettingsProvider[];
  send: SettingsSend;
}>) {
  const leave = useLeaveAddress("add", "type", "field");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [name, setName] = useState(() => type?.name ?? "");
  const [icon, setIcon] = useState<AppointmentTypeIcon>(() => type?.icon ?? "stethoscope");
  const [length, setLength] = useState(() => type?.durationMinutes ?? 30);
  const [before, setBefore] = useState(() => type?.bufferBeforeMinutes ?? 0);
  const [after, setAfter] = useState(() => type?.bufferAfterMinutes ?? 0);
  const [description, setDescription] = useState(() => type?.description ?? "");
  const [providerIds, setProviderIds] = useState<readonly string[]>(
    () =>
      type?.providerIds ??
      providers.flatMap((provider) => (provider.bookable ? [provider.id] : [])),
  );
  const [pending, setPending] = useState(false);
  const valid = name.trim() !== "";

  function minutesField(
    which: Picker,
    label: string,
    value: number,
    choices: readonly number[],
    onChange: (minutes: number) => void,
  ) {
    const items = choices.map((minutes) => ({
      value: minutes,
      label: minutes === 0 && which !== "length" ? "None" : `${String(minutes)} min`,
    }));
    const inputId = `type-${which}-input`;
    return (
      <Field>
        <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
        <Select
          items={items}
          value={value}
          open={picker === which}
          onOpenChange={(open) => {
            setPicker(open ? which : null);
          }}
          onValueChange={(next) => {
            if (next !== null) onChange(next);
          }}
        >
          <SelectTrigger id={inputId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent container={dialogRef}>
            <SelectGroup>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    );
  }

  async function save() {
    if (!valid) return;
    setPending(true);
    const values = {
      name: name.trim(),
      durationMinutes: length,
      bufferBeforeMinutes: before,
      bufferAfterMinutes: after,
      icon,
      description: description.trim() === "" ? null : description.trim(),
      providerIds,
    };
    try {
      const outcome =
        type === null
          ? await send({
              kind: "save_appointment_type",
              id: null,
              expectedVersion: null,
              ...values,
            })
          : await send(
              {
                kind: "save_appointment_type",
                id: type.id,
                expectedVersion: type.version,
                ...values,
              },
              {
                undo: {
                  headline: `${values.name} saved`,
                  detail: null,
                  inverse: {
                    kind: "save_appointment_type",
                    id: type.id,
                    expectedVersion: type.version,
                    name: type.name,
                    durationMinutes: type.durationMinutes,
                    bufferBeforeMinutes: type.bufferBeforeMinutes,
                    bufferAfterMinutes: type.bufferAfterMinutes,
                    icon: type.icon,
                    description: type.description,
                    providerIds: type.providerIds,
                  },
                  slot: `type:${type.id}`,
                },
              },
            );
      if (outcome.ok) leave();
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsSheet
      title={type === null ? "Add type" : `Edit ${type.name}`}
      testId="type-editor-dialog"
      className="settings-type-editor"
      dialogRef={dialogRef}
      busy={pending && picker === null}
      onClose={() => {
        /* Escape in an open list closes the list, not the sheet. */
        if (picker === null) leave();
        else setPicker(null);
      }}
      onSubmit={() => {
        void save();
      }}
      footer={
        <SheetActions
          busy={pending}
          valid={valid}
          submitLabel={pending ? "Saving…" : type === null ? "Add type" : "Save"}
          onCancel={() => {
            leave();
          }}
        />
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="type-name-input">Name</FieldLabel>
          <Input
            id="type-name-input"
            data-initial-focus
            required
            maxLength={120}
            autoComplete="off"
            placeholder="Procedure consult"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
        <Field>
          <FieldLabel id="type-icon-label">Icon</FieldLabel>
          <ToggleGroup
            value={[icon]}
            aria-labelledby="type-icon-label"
            className="flex-wrap gap-1.5"
            onValueChange={(next: readonly string[]) => {
              const [chosen] = next;
              if (isIcon(chosen)) setIcon(chosen);
            }}
          >
            {APPOINTMENT_TYPE_ICONS.map((choice) => (
              <ToggleGroupItem
                key={choice}
                value={choice}
                aria-label={ICON_NAMES[choice]}
                className="settings-icon-choice"
              >
                <TypeIcon icon={choice} className="size-[1.125rem]" />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        {minutesField("length", "Length", length, withValue(LENGTHS, length), setLength)}
        <div className="settings-type-extras">
          {minutesField("before", "Prep time before", before, withValue(EXTRAS, before), setBefore)}
          {minutesField("after", "Clean-up time after", after, withValue(EXTRAS, after), setAfter)}
        </div>
        {before + after === 0 ? null : (
          <FieldDescription>
            The provider is held {before + length + after} minutes for each visit.
          </FieldDescription>
        )}
        <Field>
          <FieldLabel htmlFor="type-description-input">What it is for</FieldLabel>
          <Textarea
            id="type-description-input"
            maxLength={200}
            rows={2}
            placeholder="Before a colonoscopy or upper endoscopy."
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
            }}
          />
        </Field>
        <Field>
          <FieldLabel id="type-providers-label">Seen by</FieldLabel>
          <ToggleGroup
            multiple
            value={[...providerIds]}
            aria-labelledby="type-providers-label"
            className="flex-wrap"
            onValueChange={(next: readonly string[]) => {
              setProviderIds(next);
            }}
          >
            {providers.map((provider) => (
              <ToggleGroupItem key={provider.id} value={provider.id} className="settings-type-pill">
                <Check aria-hidden="true" className="settings-type-pill-check size-3.5" />
                {provider.name}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </FieldGroup>
    </SettingsSheet>
  );
}
