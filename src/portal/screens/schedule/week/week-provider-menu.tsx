"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";

import { Avatar, AvatarFallback } from "@/design/ui/avatar";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/design/ui/menu";
import type {
  ScheduleWeek,
  WeekProviderChoice,
} from "@/portal/screens/schedule/grid/schedule-week-model";

import "./schedule-week.css";

/* The week's title is a pull-down menu (issue #345, W1b): every active
   provider, the one shown checked, then "Compare providers…". That last
   row turns the same menu into the compare picker in place (HIG Pull-down
   buttons; a menu's content may change, but it never stacks a second
   menu): up to three providers, with a live count, and Compare once two are
   picked; lanes keep the order they were picked in. Escape in
   the picker goes back to the list rather than closing the menu, the way a
   submenu backs out. In compare mode the menu opens on the picker with the
   compared providers checked. */

const COMPARE_MAX = 3;

type Mode = "list" | "compare";

function Initials({ initials }: Readonly<{ initials: string }>) {
  return (
    <Avatar size="sm" aria-hidden="true">
      <AvatarFallback>{initials}</AvatarFallback>
    </Avatar>
  );
}

export function WeekProviderMenu({
  view,
  catalog,
  onShowOne,
  onCompare,
  children,
}: Readonly<{
  view: ScheduleWeek;
  catalog: readonly WeekProviderChoice[];
  onShowOne: (providerId: string) => void;
  onCompare: (providerIds: readonly string[]) => void;
  children: ReactNode;
}>) {
  const shown = view.providers.map((provider) => provider.id);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("list");
  const [picked, setPicked] = useState<readonly string[]>(shown);

  const pickedIds = new Set(picked);
  const full = picked.length >= COMPARE_MAX;
  const upToId = useId();

  function pick(providerId: string, checked: boolean) {
    setPicked((current) =>
      checked
        ? current.includes(providerId) || current.length >= COMPARE_MAX
          ? current
          : [...current, providerId]
        : current.filter((id) => id !== providerId),
    );
  }

  return (
    <Menu
      open={open}
      onOpenChange={(next, details) => {
        if (!next && mode === "compare" && !view.compare && details.reason === "escape-key") {
          details.cancel();
          setMode("list");
          return;
        }
        if (next) {
          setMode(view.compare ? "compare" : "list");
          setPicked(shown);
        }
        setOpen(next);
      }}
    >
      <MenuTrigger className="wgi-week-trigger" aria-label={view.triggerLabel}>
        {children}
      </MenuTrigger>
      <MenuContent className="w-[17.125rem]">
        {mode === "list" ? (
          <>
            <MenuRadioGroup
              value={view.compare ? "" : (shown.at(0) ?? "")}
              onValueChange={(value: string) => {
                setOpen(false);
                onShowOne(value);
              }}
            >
              {catalog.map((provider) => (
                <MenuRadioItem key={provider.id} value={provider.id} closeOnSelect>
                  <Initials initials={provider.initials} />
                  <span className="truncate">{provider.name}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuItem
              closeOnSelect={false}
              onSelect={() => {
                setMode("compare");
              }}
            >
              Compare providers…
            </MenuItem>
          </>
        ) : (
          <>
            <MenuGroup>
              <MenuGroupLabel className="flex justify-between gap-3">
                <span>Compare up to {COMPARE_MAX}</span>
                <span aria-live="polite">
                  {picked.length} of {view.activeProviderCount} selected
                </span>
              </MenuGroupLabel>
              <span id={upToId} hidden>
                Up to {COMPARE_MAX}
              </span>
              {catalog.map((provider) => {
                const checked = pickedIds.has(provider.id);
                const capped = !checked && full;
                return (
                  <MenuCheckboxItem
                    key={provider.id}
                    value={provider.id}
                    checked={checked}
                    disabled={capped}
                    aria-describedby={capped ? upToId : undefined}
                    onCheckedChange={(next) => {
                      pick(provider.id, next);
                    }}
                  >
                    <Initials initials={provider.initials} />
                    <span className="truncate">{provider.name}</span>
                  </MenuCheckboxItem>
                );
              })}
            </MenuGroup>
            <MenuSeparator />
            <MenuItem
              disabled={picked.length < 2}
              tone="primary"
              onSelect={() => {
                onCompare(picked);
              }}
            >
              Compare
            </MenuItem>
            {view.compare ? (
              <MenuItem
                closeOnSelect={false}
                onSelect={() => {
                  setMode("list");
                }}
              >
                Show one provider
              </MenuItem>
            ) : null}
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
