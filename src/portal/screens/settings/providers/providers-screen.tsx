"use client";

import { cn } from "cn";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";

import { Button } from "@/design/ui/button";
import { Switch } from "@/design/ui/switch";
import type {
  SchedulingSettings,
  SettingsLocation,
  SettingsProvider,
} from "@/domains/scheduling/contract/settings-contracts";
import { dayRuns, placeName } from "@/domains/scheduling/hours";
import { initialsOf } from "@/platform/text/names";
import { dayHref } from "@/portal/parts/shell/schedule-links";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";
import { NeedsNewTime } from "@/portal/screens/settings/shared/needs-new-time";
import { PillToggleGroup, RetireDialog } from "@/portal/screens/settings/shared/settings-dialog";
import { SettingsPane } from "@/portal/screens/settings/shared/settings-header";
import {
  useOptimisticValue,
  useServerValue,
} from "@/portal/screens/settings/shared/settings-hooks";
import { hoursOn } from "@/portal/screens/settings/shared/settings-model";
import type { WeeklyWindow } from "@/portal/screens/settings/shared/settings-model";
import { useSettingsCommand } from "@/portal/screens/settings/shared/use-settings-command";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { AddProviderDialog, ProfileDialog } from "./provider-dialogs";
import { TimeOff } from "./time-off";
import { WeeklyHours } from "./weekly-hours";

import "@/portal/screens/settings/settings.css";

type Retired = SchedulingSettings["retiredProviders"][number];

function providerSubline(
  hours: readonly WeeklyWindow[],
  locations: readonly SettingsLocation[],
): string {
  if (hours.length === 0) return "No weekly hours";
  const places = locations.flatMap((location) =>
    hours.some((row) => row.locationId === location.id) ? [placeName(location)] : [],
  );
  return `${places.join(", ")} · ${dayRuns(hours.map((row) => row.weekday))}`;
}

function ProviderHeader({
  name,
  subtitle,
  retired = false,
  children,
}: Readonly<{ name: string; subtitle: string | null; retired?: boolean; children?: ReactNode }>) {
  return (
    <header className="flex items-center gap-4">
      <span
        aria-hidden="true"
        className={cn("settings-avatar settings-avatar-large", retired && "is-retired")}
      >
        {initialsOf(name)}
      </span>
      <div className="min-w-0 grow">
        <h2
          id="provider-name"
          className="truncate text-[1.375rem] leading-7 font-bold text-(--wgi-name-ink)"
        >
          {name}
        </h2>
        {subtitle === null ? null : (
          <p className="text-[0.8125rem] leading-5 text-(--wgi-muted-ink)">{subtitle}</p>
        )}
      </div>
      {children}
    </header>
  );
}

export function ProvidersScreen({
  settings,
  initialId,
  adding,
}: Readonly<{ settings: SchedulingSettings; initialId: string | null; adding: boolean }>) {
  const send = useSettingsCommand();
  const [chosenId, setChosenId] = useServerValue(initialId, initialId);
  const { providers, retiredProviders, locations, today } = settings;
  const retired = retiredProviders.find((provider) => provider.id === chosenId);
  const chosen =
    retired === undefined
      ? (providers.find((provider) => provider.id === chosenId) ?? providers.at(0))
      : undefined;
  const currentId = retired?.id ?? chosen?.id;

  function row(id: string, name: string, line: string, isRetired: boolean) {
    return (
      <Link
        key={id}
        href={`?provider=${encodeURIComponent(id)}`}
        replace
        scroll={false}
        aria-current={id === currentId ? "page" : undefined}
        className={cn("settings-list-row", isRetired && "is-retired")}
        onClick={() => {
          setChosenId(id);
        }}
      >
        <span aria-hidden="true" className="settings-avatar">
          {initialsOf(name)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[0.875rem] leading-5 font-semibold text-(--wgi-name-ink)">
            {name}
          </span>
          <span className="block truncate text-[0.75rem] leading-4 text-(--wgi-muted-ink)">
            {line}
          </span>
        </span>
      </Link>
    );
  }

  return (
    <SettingsPane
      title="Providers"
      action={settings.canEdit ? { href: "?add=1", label: "Add provider" } : undefined}
      className="grid grid-cols-[17rem_minmax(0,1fr)] overflow-clip rounded-2xl bg-wgi-surface"
    >
      <nav aria-label="Providers" className="flex flex-col gap-0.5 border-r border-wgi-rule p-3">
        {providers.map((provider) =>
          row(
            provider.id,
            provider.name,
            provider.bookable
              ? providerSubline(hoursOn(provider.hours, today), locations)
              : "Not taking appointments",
            false,
          ),
        )}
        {providers.length === 0 ? (
          <p className="p-2.5 text-[0.8125rem] text-(--wgi-muted-ink)" data-tour="providers-empty">
            No providers yet.
          </p>
        ) : null}
        {retiredProviders.length === 0 ? null : (
          <>
            <p className="settings-list-label">Retired</p>
            {retiredProviders.map((provider) =>
              row(provider.id, provider.name, provider.credentials ?? "Retired", true),
            )}
          </>
        )}
      </nav>
      {retired === undefined ? null : (
        <RetiredDetail key={retired.id} provider={retired} canEdit={settings.canEdit} send={send} />
      )}
      {chosen === undefined ? null : (
        <ProviderDetail key={chosen.id} provider={chosen} settings={settings} send={send} />
      )}
      {adding && settings.canEdit ? <AddProviderDialog locations={locations} send={send} /> : null}
    </SettingsPane>
  );
}

function RetiredDetail({
  provider,
  canEdit,
  send,
}: Readonly<{ provider: Retired; canEdit: boolean; send: SettingsSend }>) {
  const [pending, setPending] = useState(false);
  return (
    <section
      aria-labelledby="provider-name"
      className="flex min-w-0 flex-col gap-[1.375rem] px-8 py-7"
    >
      <ProviderHeader
        name={provider.name}
        subtitle={provider.credentials === null ? "Retired" : `${provider.credentials} · Retired`}
        retired
      >
        {canEdit ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setPending(true);
              const command = {
                id: provider.id,
                expectedVersion: provider.profileVersion,
              } as const;
              void send(
                { ...command, kind: "restore_provider" },
                {
                  undo: {
                    headline: `${provider.name} is back on the schedule`,
                    detail: null,
                    inverse: { ...command, kind: "retire_provider" },
                  },
                },
              ).finally(() => {
                setPending(false);
              });
            }}
          >
            {pending ? "Restoring…" : "Restore"}
          </Button>
        ) : null}
      </ProviderHeader>
      <p className="text-[0.875rem] leading-5 text-(--wgi-muted-ink)">
        Restoring brings back their hours, time off and appointment types as they were.
      </p>
    </section>
  );
}

function ProviderDetail({
  provider,
  settings,
  send,
}: Readonly<{ provider: SettingsProvider; settings: SchedulingSettings; send: SettingsSend }>) {
  const { canEdit, types, needsNewTime } = settings;
  const [dialog, setDialog] = useState<"profile" | "retire" | null>(null);
  const [bookable, applyBookable] = useOptimisticValue(provider.bookable, provider.profileVersion);
  const [typeIds, applyTypeIds] = useOptimisticValue(provider.typeIds, provider.typesVersion);
  const seen = new Set(typeIds);
  const shownTypes = types.filter((type) => type.active || seen.has(type.id));
  const waiting = needsNewTime.filter((entry) => entry.providerId === provider.id);

  function setProfile(next: boolean) {
    const profile = {
      kind: "set_provider_profile",
      id: provider.id,
      expectedVersion: provider.profileVersion,
      name: provider.name,
      credentials: provider.credentials,
    } as const;
    applyBookable(next, async () => {
      const outcome = await send(
        { ...profile, bookable: next },
        {
          undo: {
            headline: next
              ? `${provider.name} takes appointments`
              : `${provider.name} no longer takes appointments`,
            detail: next ? null : "Booked appointments stay.",
            inverse: { ...profile, bookable: !next },
          },
        },
      );
      return outcome.ok;
    });
  }

  function setTypes(next: readonly string[]) {
    const previous = typeIds;
    const after = new Set(next);
    const added = types.find((type) => after.has(type.id) && !seen.has(type.id));
    const removed = types.find((type) => seen.has(type.id) && !after.has(type.id));
    const command = {
      kind: "set_provider_types",
      id: provider.id,
      expectedVersion: provider.typesVersion,
    } as const;
    applyTypeIds(next, async () => {
      const outcome = await send(
        { ...command, typeIds: next },
        {
          undo: {
            headline:
              added === undefined
                ? `${provider.name} no longer sees ${removed?.name ?? "that type"}`
                : `${provider.name} sees ${added.name}`,
            detail: null,
            inverse: { ...command, typeIds: previous },
          },
        },
      );
      return outcome.ok;
    });
  }

  return (
    <section
      aria-labelledby="provider-name"
      className="flex min-w-0 flex-col gap-[1.375rem] px-8 py-7"
    >
      <ProviderHeader name={provider.name} subtitle={provider.credentials}>
        <label className="flex items-center gap-3 text-[0.8125rem] font-semibold text-(--wgi-name-ink)">
          Takes appointments
          <Switch checked={bookable} disabled={!canEdit} onCheckedChange={setProfile} />
        </label>
        {canEdit ? (
          <MoreMenu
            label={`More for ${provider.name}`}
            widthClass="min-w-56"
            items={[
              {
                label: "Edit name and credentials",
                onSelect: () => {
                  setDialog("profile");
                },
              },
              {
                label: "Retire…",
                separated: true,
                onSelect: () => {
                  setDialog("retire");
                },
              },
            ]}
          />
        ) : null}
      </ProviderHeader>

      <NeedsNewTime entries={waiting} withProvider={false} />
      <WeeklyHours provider={provider} settings={settings} send={send} />
      <TimeOff provider={provider} settings={settings} send={send} />

      <section aria-labelledby="provider-types" className="flex flex-col gap-3">
        <h3 id="provider-types" className="settings-section-title">
          Sees these appointment types
        </h3>
        {shownTypes.length === 0 ? (
          <p className="text-[0.8125rem] text-(--wgi-muted-ink)">No appointment types yet.</p>
        ) : (
          <PillToggleGroup
            items={shownTypes.map((type) => ({
              id: type.id,
              name: type.name,
              retired: !type.active,
            }))}
            value={typeIds}
            disabled={!canEdit}
            ariaLabelledBy="provider-types"
            onChange={setTypes}
          />
        )}
      </section>
      {dialog === "profile" ? (
        <ProfileDialog
          provider={provider}
          send={send}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "retire" ? (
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
          onClose={() => {
            setDialog(null);
          }}
          blockedLink={(conflicts) => (
            <Link
              href={dayHref(conflicts[0]?.date ?? null)}
              className="settings-text-command self-start"
            >
              Open the first day on the schedule
            </Link>
          )}
        >
          They leave the schedule and can&apos;t be booked. Their hours, time off and appointment
          types are kept, so they can be restored.
        </RetireDialog>
      ) : null}
    </section>
  );
}
