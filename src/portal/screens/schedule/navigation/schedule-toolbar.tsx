"use client";

import { useShortcut } from "@ui-sdk/react/shortcuts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, use, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import type { CSSProperties, ReactNode } from "react";

import { ChevronLeft, ChevronRight } from "@/design/icons";
import { PlainButton } from "@/design/ui/button";
import { createPopoverController } from "@/design/ui/controllers";
import type { PopoverController } from "@/design/ui/controllers";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { Popover, PopoverClose, PopoverContent, PopoverTitle } from "@/design/ui/popover";
import { SegmentedControl } from "@/design/ui/segmented-control";
import type { SegmentedControlOption } from "@/design/ui/segmented-control";
import { SCHEDULE_SHORTCUTS, spokenKeys } from "@/portal/parts/shell/schedule-shortcut-list";
import { ScheduleSearch } from "@/portal/screens/schedule/search/schedule-search";

import "@/portal/screens/schedule/schedule.css";
import "@/portal/screens/schedule/day/schedule-day.css";

/* Schedule navigation context, keyboard shortcuts + popover list, and shared
   header controls (date arrows + Today + search + Day/Week/Month switch). */

type ScheduleView = "day" | "week" | "month";

export type CssVars = CSSProperties & Record<`--${string}`, string | number>;

const MINUTE_MS = 60_000;
const subscribeMinute = (onChange: () => void) => {
  const timer = window.setInterval(onChange, MINUTE_MS / 4);
  return () => {
    window.clearInterval(timer);
  };
};

/** The current minute in epoch milliseconds, or null before hydration. */
export function useMinuteClock(): number | null {
  return useSyncExternalStore(
    subscribeMinute,
    () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS,
    () => null,
  );
}

interface ScheduleMove {
  readonly view: ScheduleView | null;
  readonly instant: boolean;
}

interface ScheduleNavigationValue {
  readonly pending: ScheduleMove | null;
  readonly navigate: (href: string, move: ScheduleMove) => void;
}

const ScheduleNavigationContext = createContext<ScheduleNavigationValue | null>(null);

function useScheduleNavigation(): ScheduleNavigationValue {
  const value = use(ScheduleNavigationContext);
  if (value === null)
    throw new Error("useScheduleNavigation must be used inside ScheduleNavigation");
  return value;
}

export function ScheduleNavigation({ children }: Readonly<{ children: ReactNode }>) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [move, setMove] = useState<ScheduleMove | null>(null);
  const pending = isPending ? move : null;
  const value = useMemo<ScheduleNavigationValue>(
    () => ({
      pending,
      navigate(href, next) {
        setMove(next);
        startTransition(() => {
          router.push(href);
        });
      },
    }),
    [pending, router],
  );
  return <ScheduleNavigationContext value={value}>{children}</ScheduleNavigationContext>;
}

/** Marks a view's section while a move away from it waits on the server. */
export function usePendingSection() {
  const { pending } = useScheduleNavigation();
  return pending === null ? {} : { "aria-busy": true, "data-pending": "" };
}

/* ---- Single-key shortcuts and their popover list ---- */

export interface ShortcutTargets {
  readonly today: string;
  readonly next: string | null;
  readonly previous: string | null;
  readonly day: string | null;
  readonly week: string | null;
  readonly month: string | null;
}

/* The page's keys rest while focus is in a popup: a booking card, the
   patient search's list, a menu. Text fields and modals rest them already. */
const onThePage = () => (document.activeElement?.closest("[popover]") ?? null) === null;

/** One letter moves the Schedule, at once. Held down, it keeps moving. */
function useMoveKey(
  key: string,
  description: string,
  href: string | null,
  view: ScheduleView | null = null,
): void {
  const { navigate } = useScheduleNavigation();
  useShortcut(
    href === null ? null : key,
    () => {
      if (href !== null) navigate(href, { view, instant: true });
    },
    { description, when: onThePage, repeat: true },
  );
}

export function useScheduleShortcuts(targets: Readonly<ShortcutTargets>, onHelp: () => void) {
  useMoveKey("t", "Today", targets.today);
  useMoveKey("j", "Next day, week or month", targets.next);
  useMoveKey("k", "Previous day, week or month", targets.previous);
  useMoveKey("d", "Day", targets.day, "day");
  useMoveKey("w", "Week", targets.week, "week");
  useMoveKey("m", "Month", targets.month, "month");
  useShortcut("?", onHelp, { description: "Keyboard shortcuts", when: onThePage });
  useShortcut(
    "/",
    () => {
      document.querySelector<HTMLInputElement>("[data-schedule-search] input")?.focus();
    },
    { description: "Search patients", when: onThePage },
  );
}

export function ShortcutsList({
  controller,
  anchor,
  side,
}: Readonly<{
  controller: PopoverController;
  /** A selector: the list may open before the control it stands beside. */
  anchor: string;
  side: "top" | "bottom";
}>) {
  return (
    <Popover controller={controller}>
      <PopoverContent
        className="wgi-shortcuts"
        anchor={anchor}
        side={side}
        align={side === "top" ? "start" : "end"}
        alignOffset={side === "top" ? -23 : 0}
        sideOffset={side === "top" ? 12 : 8}
      >
        <header className="wgi-shortcuts-head">
          <PopoverTitle>Keyboard shortcuts</PopoverTitle>
          <PopoverClose className="wgi-shortcuts-close" aria-label="Close">
            <Kbd>Esc</Kbd>
            <span aria-hidden="true">Close</span>
          </PopoverClose>
        </header>
        {SCHEDULE_SHORTCUTS.map((group) => (
          <section key={group.title} className="wgi-shortcuts-group">
            <h2 className="mt-0 mb-2 font-[inherit] text-[0.875rem] leading-[20px] font-medium text-wgi-muted">
              {group.title}
            </h2>
            <dl className="grid gap-2">
              {group.shortcuts.map((shortcut) => (
                <div
                  key={shortcut.does}
                  className="grid grid-cols-[88px_minmax(0,1fr)] items-center"
                >
                  <dt>
                    <span className="sr-only">{spokenKeys(shortcut.keys)}</span>
                    <KbdGroup aria-hidden="true">
                      {shortcut.keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </KbdGroup>
                  </dt>
                  <dd className="text-[0.8125rem] leading-[18px] text-wgi-name">{shortcut.does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/* ---- Header controls ---- */

const VIEW_OPTIONS: readonly SegmentedControlOption<ScheduleView>[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

function ScheduleArrow({
  href,
  label,
  children,
}: Readonly<{ href: string | null; label: string; children: ReactNode }>) {
  if (href === null)
    return (
      <PlainButton className="wgi-schedule-arrow" disabled aria-label={label}>
        {children}
      </PlainButton>
    );
  return (
    <Link href={href} className="wgi-schedule-arrow" aria-label={label}>
      {children}
    </Link>
  );
}

/** Shared prev/next arrows and Today link for Day, Week, and Month headers. */
export function ScheduleDateNav({
  targets,
  unit,
}: Readonly<{ targets: ShortcutTargets; unit: ScheduleView }>) {
  return (
    <>
      <div className="flex gap-1">
        <ScheduleArrow href={targets.previous} label={`Previous ${unit}`}>
          <ChevronLeft width={20} height={20} />
        </ScheduleArrow>
        <ScheduleArrow href={targets.next} label={`Next ${unit}`}>
          <ChevronRight width={20} height={20} />
        </ScheduleArrow>
      </div>
      <Link href={targets.today} className="wgi-schedule-today">
        Today
      </Link>
    </>
  );
}

export function ScheduleTools({
  value,
  targets,
  children,
}: Readonly<{
  value: ScheduleView;
  targets: ShortcutTargets;
  children?: ReactNode;
}>) {
  const { pending, navigate } = useScheduleNavigation();
  return (
    <div className="wgi-schedule-tools">
      {children}
      <ScheduleSearch />
      <SegmentedControl<ScheduleView>
        aria-label="View"
        paper="glass"
        motion={pending?.instant === true ? "none" : "wgi"}
        options={VIEW_OPTIONS}
        value={pending?.view ?? value}
        className="w-auto"
        onValueChange={(next, { source }) => {
          const href = targets[next];
          if (href !== null) navigate(href, { view: next, instant: source === "keyboard" });
        }}
      />
    </div>
  );
}

export function ScheduleToolsWithShortcuts({
  value,
  targets,
}: Readonly<{ value: ScheduleView; targets: ShortcutTargets }>) {
  const [shortcuts] = useState(() => createPopoverController());
  useScheduleShortcuts(targets, () => {
    void shortcuts.open();
  });
  return (
    <>
      <ScheduleTools value={value} targets={targets} />
      <ShortcutsList controller={shortcuts} anchor=".wgi-schedule-tools" side="bottom" />
    </>
  );
}
