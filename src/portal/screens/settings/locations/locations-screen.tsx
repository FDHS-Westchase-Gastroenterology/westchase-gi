"use client";

import { toast } from "@ui-sdk/react/toast";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { ExternalLink, MapPin } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { placeUrl } from "@/domains/practice/site";
import type {
  SchedulingSettings,
  SettingsLocation,
  SettingsProvider,
} from "@/domains/scheduling/contract/settings-contracts";
import { dayRuns, hoursByDays, longDay, placeName, shortName } from "@/domains/scheduling/hours";
import { initialsOf } from "@/platform/text/names";
import { MoreMenu } from "@/portal/screens/settings/shared/more-menu";
import { NeedsNewTime } from "@/portal/screens/settings/shared/needs-new-time";
import { RetireDialog } from "@/portal/screens/settings/shared/settings-dialog";
import { AvatarStack, SettingsPane } from "@/portal/screens/settings/shared/settings-header";
import { hoursOn } from "@/portal/screens/settings/shared/settings-model";
import { useSettingsCommand } from "@/portal/screens/settings/shared/use-settings-command";
import type { SettingsSend } from "@/portal/screens/settings/shared/use-settings-command";

import { ClosedDays } from "./closed-days";
import { LocationEditorDialog } from "./location-editor-dialog";

import "@/portal/screens/settings/settings.css";

function addressOf({ street, city, region, postal }: Readonly<SettingsLocation>): string {
  if (street === null || city === null) return "No address yet";
  return `${street}, ${city}, ${region ?? ""} ${postal ?? ""}`.trim();
}

function providersHere(
  location: Readonly<SettingsLocation>,
  providers: readonly SettingsProvider[],
  today: string,
) {
  const here = new Set(location.providerIds);
  const officeDays = new Set(location.hours.map((day) => day.weekday));
  return providers.flatMap((provider) => {
    if (!here.has(provider.id)) return [];
    const days = new Set(
      hoursOn(provider.hours, today).flatMap((row) =>
        row.locationId === location.id ? [row.weekday] : [],
      ),
    );
    const some = days.size > 0 && [...officeDays].some((day) => !days.has(day));
    const only = days.size === 1 ? [...days].at(0) : undefined;
    const when = !some ? "" : only === undefined ? dayRuns(days) : `${longDay(only)}s`;
    return [
      {
        id: provider.id,
        initials: initialsOf(provider.name),
        label: when === "" ? shortName(provider.name) : `${shortName(provider.name)} (${when})`,
      },
    ];
  });
}

function LocationCard({
  location,
  settings,
  send,
  onRetire,
}: Readonly<{
  location: SettingsLocation;
  settings: SchedulingSettings;
  send: SettingsSend;
  onRetire: () => void;
}>) {
  const { canEdit, today, providers, needsNewTime } = settings;
  const staff = providersHere(location, providers, today);
  const waiting = needsNewTime.filter((entry) => entry.locationId === location.id);
  const titleId = `location-${location.id}`;

  return (
    <article
      aria-labelledby={titleId}
      className="flex min-w-0 flex-1 flex-col overflow-clip rounded-2xl border border-wgi-rule bg-white"
    >
      <header className="flex items-center gap-3 px-5 pt-[1.125rem] pb-4">
        <span
          aria-hidden="true"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-teal-50 text-teal-700"
        >
          <MapPin className="size-[1.125rem]" />
        </span>
        <div className="flex min-w-0 grow flex-col gap-0.5">
          <h2 id={titleId} className="text-[1.125rem] leading-6 font-bold text-wgi-name">
            {placeName(location)}
          </h2>
          <p className="text-[0.8125rem] leading-[1.125rem] text-wgi-muted">
            {addressOf(location)}
          </p>
        </div>
        {canEdit ? (
          <>
            <Link
              href={`?edit=${location.id}`}
              scroll={false}
              aria-label={`Edit ${location.name}`}
              className="settings-text-command text-[0.875rem]"
            >
              Edit
            </Link>
            <MoreMenu
              label={`More for ${location.name}`}
              widthClass="min-w-48"
              items={[{ label: "Retire this office…", onSelect: onRetire }]}
            />
          </>
        ) : null}
      </header>
      {location.mapsQuery === null ? (
        <div aria-hidden="true" className="settings-location-map" />
      ) : (
        <a
          href={placeUrl(location.mapsQuery)}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${location.name} in Maps`}
          className="settings-location-map"
        >
          {location.requestLocation === null ? null : (
            <Image
              src={`/images/locations/${location.requestLocation}-map.svg`}
              alt=""
              width={518}
              height={140}
              className="h-[140px] w-full object-cover"
            />
          )}
          <span aria-hidden="true" className="settings-location-maps-chip">
            <ExternalLink className="size-3.5" />
            Open in Maps
          </span>
        </a>
      )}
      <div className="flex min-h-12 items-center gap-3 border-t border-wgi-rule px-5 py-2 text-[0.875rem]">
        <span className="me-auto shrink-0 text-wgi-muted">Office hours</span>
        <span className="text-end font-semibold text-wgi-name">
          {location.hours.length === 0 ? "Not set" : hoursByDays(location.hours, " · ")}
        </span>
      </div>
      <div className="flex min-h-12 items-center gap-3 border-t border-wgi-rule px-5 py-2 text-[0.875rem]">
        <span className="me-auto shrink-0 text-wgi-muted">Providers here</span>
        {staff.length === 0 ? (
          <span className="text-end font-semibold text-wgi-name">None yet</span>
        ) : (
          <span className="flex min-w-0 items-center justify-end gap-2.5">
            <AvatarStack items={staff} className="settings-location-avatar" />
            <span className="text-end text-[0.8125rem] text-(--wgi-muted-ink)">
              {staff.map((provider) => provider.label).join(", ")}
            </span>
          </span>
        )}
      </div>
      <ClosedDays location={location} today={today} canEdit={canEdit} send={send} />
      {waiting.length === 0 ? null : (
        <div className="px-5 pb-4">
          <NeedsNewTime entries={waiting} withProvider />
        </div>
      )}
    </article>
  );
}

export function LocationsScreen({
  settings,
  editingId,
}: Readonly<{ settings: SchedulingSettings; editingId: string | null }>) {
  const send = useSettingsCommand();
  const { locations, retiredLocations, canEdit } = settings;
  const [retiring, setRetiring] = useState<SettingsLocation | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const editing =
    editingId === null ? undefined : locations.find((location) => location.id === editingId);

  return (
    <SettingsPane title="Locations" className="flex flex-col gap-3.5">
      <div className="flex items-start gap-4">
        {locations.map((location) => (
          <LocationCard
            key={location.id}
            location={location}
            settings={settings}
            send={send}
            onRetire={() => {
              setRetiring(location);
            }}
          />
        ))}
      </div>
      {locations.length === 0 ? (
        <p className="text-[0.8125rem] text-(--wgi-muted-ink)">No offices yet.</p>
      ) : null}
      {retiredLocations.length === 0 ? null : (
        <section aria-labelledby="retired-offices" className="mt-2 flex flex-col gap-2">
          <h2 id="retired-offices" className="settings-section-title">
            Retired offices
          </h2>
          <ul className="flex flex-col gap-2">
            {retiredLocations.map((location) => (
              <li key={location.id} className="settings-time-off-row">
                <MapPin aria-hidden="true" className="size-4 shrink-0 text-(--wgi-muted-ink)" />
                <span className="grow text-[0.875rem] font-semibold text-(--wgi-name-ink)">
                  {placeName(location)}
                </span>
                {canEdit ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={restoring === location.id}
                    onClick={() => {
                      setRestoring(location.id);
                      void send({
                        kind: "restore_location",
                        id: location.id,
                        expectedVersion: location.detailsVersion,
                      }).finally(() => {
                        setRestoring(null);
                      });
                    }}
                  >
                    {restoring === location.id ? "Restoring…" : "Restore"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      {canEdit && editing !== undefined ? (
        <LocationEditorDialog key={editing.id} location={editing} send={send} />
      ) : null}
      {retiring === null ? null : (
        <RetireDialog
          what="office"
          name={placeName(retiring)}
          retire={async () => {
            const outcome = await send(
              {
                kind: "retire_location",
                id: retiring.id,
                expectedVersion: retiring.detailsVersion,
              },
              { quiet: true },
            );
            if (outcome.ok) toast.success(`${placeName(retiring)} is retired`);
            return outcome;
          }}
          onClose={() => {
            setRetiring(null);
          }}
        >
          {placeName(retiring)} leaves the schedule and can&apos;t be booked. Every provider&apos;s
          hours there end today; their hours at other offices stay.
        </RetireDialog>
      )}
    </SettingsPane>
  );
}
