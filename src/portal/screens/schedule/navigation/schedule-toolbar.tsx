"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import type { CSSProperties, ReactNode, Ref, RefObject } from "react";

import { ChevronLeft, ChevronRight } from "@/design/icons";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { Popover, PopoverClose, PopoverContent, PopoverTitle } from "@/design/ui/popover";
import type { PopoverChangeDetails, PopoverHandle } from "@/design/ui/popover-behavior";
import { SegmentedControl } from "@/design/ui/segmented-control";
import type { SegmentedControlOption } from "@/design/ui/segmented-control";
import { SCHEDULE_SHORTCUTS, spokenKeys } from "@/portal/parts/shell/schedule-shortcut-list";
import { ScheduleSearch } from "@/portal/screens/schedule/search/schedule-search";

import "@/portal/screens/schedule/schedule.css";
import "@/portal/screens/schedule/day/schedule-day.css";

/* Schedule navigation context, keyboard shortcuts + popover list, and shared
   header controls (date arrows + Today + search + Day/Week/Month switch). */

export type ScheduleView = "day" | "week" | "month";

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

const OWNS_KEYS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="dialog"], [role="menu"], [role="listbox"]';

const VIEW_KEYS: ReadonlyMap<string, ScheduleView> = new Map([
  ["d", "day"],
  ["w", "week"],
  ["m", "month"],
]);

export function useScheduleShortcuts(targets: Readonly<ShortcutTargets>, onHelp: () => void) {
  const { navigate } = useScheduleNavigation();

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest(OWNS_KEYS) !== null) return;
    if (event.key === "?") {
      event.preventDefault();
      onHelp();
      return;
    }
    if (event.key === "/") {
      const search = document.querySelector<HTMLInputElement>("[data-schedule-search] input");
      if (search === null) return;
      event.preventDefault();
      search.focus();
      return;
    }
    if (event.shiftKey) return;
    const key = event.key.toLowerCase();
    const href = {
      t: targets.today,
      j: targets.next,
      k: targets.previous,
      d: targets.day,
      w: targets.week,
      m: targets.month,
    }[key];
    if (href === undefined || href === null) return;
    event.preventDefault();
    navigate(href, { view: VIEW_KEYS.get(key) ?? null, instant: true });
  });

  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}

export function ShortcutsList({
  open,
  onOpenChange,
  handle,
  anchor,
  side,
  keyed,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean, details: PopoverChangeDetails) => void;
  handle?: PopoverHandle<undefined>;
  anchor: RefObject<HTMLElement | null>;
  side: "top" | "bottom";
  keyed: boolean;
}>) {
  return (
    <Popover handle={handle} open={open} onOpenChange={onOpenChange}>
      <PopoverContent
        className="wgi-shortcuts"
        motion={keyed ? "none" : "wgi"}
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
            <h2 className="wgi-shortcuts-group-title">{group.title}</h2>
            <dl className="wgi-shortcuts-rows">
              {group.shortcuts.map((shortcut) => (
                <div key={shortcut.does} className="wgi-shortcuts-row">
                  <dt className="wgi-shortcuts-keys">
                    <span className="sr-only">{spokenKeys(shortcut.keys)}</span>
                    <KbdGroup aria-hidden="true">
                      {shortcut.keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </KbdGroup>
                  </dt>
                  <dd className="wgi-shortcuts-does">{shortcut.does}</dd>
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
      <button type="button" className="wgi-schedule-arrow" disabled aria-label={label}>
        {children}
      </button>
    );
  return (
    <Link href={href} className="wgi-schedule-arrow" aria-label={label}>
      {children}
    </Link>
  );
}

/** Shared prev/next arrows and Today link for Day, Week, and Month headers. */
export function ScheduleDateNav({
  previous,
  next,
  todayHref,
  unit,
}: Readonly<{
  previous: string | null;
  next: string | null;
  todayHref: string;
  unit: ScheduleView;
}>) {
  return (
    <>
      <div className="wgi-schedule-arrows">
        <ScheduleArrow href={previous} label={`Previous ${unit}`}>
          <ChevronLeft width={20} height={20} />
        </ScheduleArrow>
        <ScheduleArrow href={next} label={`Next ${unit}`}>
          <ChevronRight width={20} height={20} />
        </ScheduleArrow>
      </div>
      <Link href={todayHref} className="wgi-schedule-today">
        Today
      </Link>
    </>
  );
}

export function ScheduleTools({
  value,
  targets,
  toolsRef,
  children,
}: Readonly<{
  value: ScheduleView;
  targets: ShortcutTargets;
  toolsRef?: Ref<HTMLDivElement>;
  children?: ReactNode;
}>) {
  const { pending, navigate } = useScheduleNavigation();
  const keyed = useRef(false);
  return (
    <div ref={toolsRef} className="wgi-schedule-tools">
      {children}
      <ScheduleSearch />
      <SegmentedControl<ScheduleView>
        aria-label="View"
        paper="glass"
        motion={pending?.instant === true ? "none" : "wgi"}
        options={VIEW_OPTIONS}
        value={pending?.view ?? value}
        className="w-auto"
        onPointerDown={() => {
          keyed.current = false;
        }}
        onKeyDownCapture={() => {
          keyed.current = true;
        }}
        onValueChange={(next) => {
          const href = targets[next];
          if (href !== null) navigate(href, { view: next, instant: keyed.current });
        }}
      />
    </div>
  );
}

export function ScheduleToolsWithShortcuts({
  value,
  targets,
}: Readonly<{ value: ScheduleView; targets: ShortcutTargets }>) {
  const tools = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useScheduleShortcuts(targets, () => {
    setOpen(true);
  });
  return (
    <>
      <ScheduleTools value={value} targets={targets} toolsRef={tools} />
      <ShortcutsList open={open} onOpenChange={setOpen} anchor={tools} side="bottom" keyed />
    </>
  );
}
