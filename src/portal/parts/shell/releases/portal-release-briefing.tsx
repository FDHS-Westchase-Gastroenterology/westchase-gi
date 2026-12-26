"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  startTransition,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentProps } from "react";

import { ArrowRight, ChevronDown, X } from "@/design/icons";
import { Button, PlainButton } from "@/design/ui/button";
import { buttonVariants } from "@/design/ui/button-variants";
import type { ChangeDetails, PopoverOpenChangeReason } from "@/design/ui/controllers";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/design/ui/popover";
import {
  acknowledgePortalReleaseAction,
  hidePortalReleaseAction,
  openPortalReleaseAction,
  recordPortalReleaseDismissAction,
  recordPortalReleaseGuideOpenAction,
} from "@/domains/releases/actions";
import type { PortalReleaseActionResult } from "@/domains/releases/actions";
import { PORTAL_RELEASE_BRIEFING } from "@/domains/releases/contract";
import type { PortalReleaseState as PortalReleaseViewState } from "@/domains/releases/contract";

interface PortalNavigator {
  push: (href: string) => void;
}

interface PortalReleaseContextValue {
  available: boolean;
  announcementVisible: boolean;
  homeOpen: boolean;
  quickOpen: boolean;
  quickMotion: boolean;
  firstOpenMotion: boolean;
  actionPending: boolean;
  guidePending: boolean;
  actionError: string | null;
  quickButtonRef: React.RefObject<HTMLButtonElement | null>;
  openHome: (animate: boolean) => void;
  /** `refocus` when the summary was closed from inside it, so focus needs somewhere to go. */
  dismiss: (refocus: boolean) => void;
  acknowledge: () => void;
  hide: () => void;
  openQuick: (animate: boolean) => void;
  openGuide: (navigator: Readonly<PortalNavigator>) => void;
}

const OPEN_NOT_SAVED =
  "The update is open, but the portal could not save that preference. It may appear as new again later.";

const PortalReleaseContext = createContext<PortalReleaseContextValue | null>(null);

function usePortalRelease(): PortalReleaseContextValue {
  const context = use(PortalReleaseContext);
  if (!context) {
    throw new Error("Portal release briefing must be rendered inside its provider.");
  }
  return context;
}

export function PortalReleaseProvider({
  children,
  eligible,
  initialState,
}: Readonly<{
  children: React.ReactNode;
  eligible: boolean;
  initialState: PortalReleaseViewState;
}>) {
  const pathname = usePathname();
  const [available, setAvailable] = useState(initialState.status === "available");
  const [homeOpen, setHomeOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickMotion, setQuickMotion] = useState(true);
  const [firstOpenMotion, setFirstOpenMotion] = useState(true);
  const [hidden, setHidden] = useState(
    initialState.status === "hidden" ||
      initialState.status === "expired" ||
      initialState.status === "unavailable" ||
      !eligible,
  );
  const [actionPending, setActionPending] = useState(false);
  const [guidePending, setGuidePending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const quickButtonRef = useRef<HTMLButtonElement>(null);
  const previousPathname = useRef(pathname);

  useEffect(() => {
    if (previousPathname.current === pathname) return undefined;
    previousPathname.current = pathname;
    const frame = requestAnimationFrame(() => {
      setQuickOpen(false);
      if (pathname !== "/admin") setHomeOpen(false);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [pathname]);

  const runAction = useCallback(
    (
      action: (releaseId: string) => Promise<PortalReleaseActionResult>,
      failureMessage: string,
      settled?: (ok: boolean) => void,
    ) => {
      setActionError(null);
      startTransition(async () => {
        let ok = false;
        try {
          ok = (await action(PORTAL_RELEASE_BRIEFING.id)).ok;
        } catch {
          ok = false;
        }
        setActionError(ok ? null : failureMessage);
        settled?.(ok);
      });
    },
    [],
  );

  const closePanels = useCallback(() => {
    setHomeOpen(false);
    setQuickOpen(false);
  }, []);

  const dismiss = useCallback(
    (refocus: boolean) => {
      closePanels();
      runAction(
        recordPortalReleaseDismissAction,
        "The summary closed, but the portal could not record that dismissal.",
      );
      if (refocus) requestAnimationFrame(() => quickButtonRef.current?.focus());
    },
    [closePanels, runAction],
  );

  const commitPreference = useCallback(
    (
      action: (releaseId: string) => Promise<PortalReleaseActionResult>,
      failureMessage: string,
      onSuccess: () => void,
    ) => {
      setActionPending(true);
      runAction(action, failureMessage, (ok) => {
        setActionPending(false);
        if (!ok) return;
        closePanels();
        onSuccess();
      });
    },
    [closePanels, runAction],
  );

  const openHome = useCallback(
    (animate: boolean) => {
      setFirstOpenMotion(animate);
      setAvailable(true);
      setHomeOpen(true);
      runAction(openPortalReleaseAction, OPEN_NOT_SAVED);
    },
    [runAction],
  );

  const acknowledge = useCallback(() => {
    commitPreference(
      acknowledgePortalReleaseAction,
      "The portal could not save that preference. The update will stay available so nothing is lost.",
      () => {
        requestAnimationFrame(() => quickButtonRef.current?.focus());
      },
    );
  }, [commitPreference]);

  const hide = useCallback(() => {
    commitPreference(
      hidePortalReleaseAction,
      "The portal could not hide the update. It will remain available so the preference is not misrepresented.",
      () => {
        setHidden(true);
      },
    );
  }, [commitPreference]);

  const openQuick = useCallback(
    (animate: boolean) => {
      setQuickMotion(animate);
      setQuickOpen(true);
      runAction(openPortalReleaseAction, OPEN_NOT_SAVED);
    },
    [runAction],
  );

  const openGuide = useCallback(
    (navigator: Readonly<PortalNavigator>) => {
      setGuidePending(true);
      runAction(
        recordPortalReleaseGuideOpenAction,
        "The guide is opening, but the portal could not record that selection.",
        () => {
          setGuidePending(false);
          navigator.push(PORTAL_RELEASE_BRIEFING.guideHref);
        },
      );
    },
    [runAction],
  );

  const value = useMemo<PortalReleaseContextValue>(
    () => ({
      available: available && !hidden,
      announcementVisible: eligible && initialState.status === "unseen" && !available && !hidden,
      homeOpen,
      quickOpen,
      quickMotion,
      firstOpenMotion,
      actionPending,
      guidePending,
      actionError,
      quickButtonRef,
      openHome,
      dismiss,
      acknowledge,
      hide,
      openQuick,
      openGuide,
    }),
    [
      acknowledge,
      actionError,
      actionPending,
      available,
      dismiss,
      eligible,
      firstOpenMotion,
      guidePending,
      hidden,
      hide,
      homeOpen,
      initialState.status,
      openGuide,
      openHome,
      openQuick,
      quickMotion,
      quickOpen,
    ],
  );

  return (
    <PortalReleaseContext value={value}>
      {children}
      <span className="sr-only" aria-live="polite">
        {actionError}
      </span>
    </PortalReleaseContext>
  );
}

const SIGNAL_LINES = ["long", "medium", "short"] as const;

function ReleaseSignal({
  animate,
  resolved,
  compact = false,
}: Readonly<{ animate: boolean; resolved: boolean; compact?: boolean }>) {
  return (
    <span
      aria-hidden="true"
      className="release-signal"
      data-animate={animate}
      data-resolved={resolved}
      data-compact={compact}
    >
      <span className="release-signal__list">
        {SIGNAL_LINES.map((size) => (
          <span key={size} className="release-signal__row">
            <span className="release-signal__dot" />
            <span className={`release-signal__line release-signal__line--${size}`} />
          </span>
        ))}
      </span>
      <svg className="release-signal__check" viewBox="0 0 24 24">
        <path d="m6.5 12.5 3.3 3.3 7.7-8" />
      </svg>
    </span>
  );
}

const RELEASE_HIGHLIGHTS = [
  ["Say what happened.", "Pick the call's real outcome — the portal sets the status itself."],
  ["Save once.", "Outcome, call-again timing, and note save together."],
  ["Work from the top.", "New requests and due call-agains rise. Scheduled requests stay visible."],
] as const;

/* The summary itself, laid over the page from `anchor` so the queue never moves. */
function ReleaseSummary({
  anchor,
  finalFocus,
}: Readonly<Pick<ComponentProps<typeof PopoverContent>, "anchor" | "finalFocus">>) {
  const router = useRouter();
  const { acknowledge, actionError, actionPending, guidePending, hide, openGuide } =
    usePortalRelease();

  return (
    <PopoverContent
      anchor={anchor}
      align="end"
      collisionPadding={20}
      initialFocus="content"
      finalFocus={finalFocus}
      motion="none"
      className="release-summary overflow-auto rounded-(--radius-lg) border-0"
    >
      <div className="flex items-start justify-between gap-5">
        <div>
          <p className="text-[0.8rem] font-bold text-[var(--portal-attention-ink)]">
            Updated August 6
          </p>
          <PopoverTitle className="mt-1 text-[1.25rem] leading-snug font-black text-[var(--color-ink)]">
            Record what happened — the portal does the rest
          </PopoverTitle>
        </div>
        <PopoverClose aria-label="Close what’s new" className="release-icon-button">
          <X className="h-5 w-5" />
        </PopoverClose>
      </div>

      <dl className="mt-5 divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
        {RELEASE_HIGHLIGHTS.map(([term, detail], index) => {
          const releaseRowStyle: React.CSSProperties = {};
          Object.assign(releaseRowStyle, { "--release-row": String(index) });
          return (
            <div
              key={term}
              className="release-summary__row grid gap-1 py-3 sm:grid-cols-[10rem_1fr] sm:gap-4"
              style={releaseRowStyle}
            >
              <dt className="font-black text-[var(--color-ink)]">{term}</dt>
              <dd className="text-[0.92rem] leading-relaxed text-[var(--color-body)]">{detail}</dd>
            </div>
          );
        })}
      </dl>

      <p className="mt-4 text-[0.86rem] leading-relaxed text-[var(--color-muted-ink)]">
        Also improved: language help on the patient site now appears only when useful, and the
        review invitation is simpler.
      </p>

      {actionError !== null && actionError !== "" ? (
        <p
          role="status"
          className="mt-4 rounded-[var(--radius-sm)] bg-[var(--color-amber-soft)] px-3 py-2 text-[0.86rem] leading-relaxed text-[var(--color-ink)]"
        >
          {actionError}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <Link href="/admin" data-slot="button" className={buttonVariants({ variant: "amber" })}>
          Open Home
          <ArrowRight className="h-4 w-4" />
        </Link>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            openGuide(router);
          }}
          disabled={guidePending}
        >
          {guidePending ? "Opening guide…" : "See the 2-minute guide"}
        </Button>
        <PlainButton
          onClick={acknowledge}
          disabled={actionPending}
          className="min-h-11 rounded-[var(--radius-sm)] px-3 text-[0.9rem] font-bold text-[var(--color-teal-ink)] underline-offset-2 hover:underline disabled:cursor-wait disabled:opacity-65"
        >
          {actionPending ? "Saving…" : "Got it"}
        </PlainButton>
      </div>

      <PlainButton
        onClick={hide}
        disabled={actionPending}
        className="mt-3 min-h-11 text-[0.82rem] font-bold text-[var(--color-muted-ink)] underline underline-offset-2 disabled:cursor-wait disabled:opacity-65"
      >
        Hide this update now
      </PlainButton>
    </PopoverContent>
  );
}

/** Closing by pressing or moving elsewhere leaves focus where the person put it. */
function wasClosedFromInside(details: Readonly<ChangeDetails<PopoverOpenChangeReason>>): boolean {
  return details.reason !== "outside-press" && details.reason !== "focus-out";
}

export function PortalReleaseHomeAnnouncement() {
  const { dismiss, firstOpenMotion, homeOpen, openHome, announcementVisible } = usePortalRelease();

  if (!announcementVisible && !homeOpen) return null;

  return (
    <aside
      aria-labelledby="portal-release-title"
      data-testid="portal-release-announcement"
      className="portal-release-home mt-6"
    >
      <div className="flex flex-col gap-4 rounded-[var(--radius-lg)] border border-[var(--color-line-2)] bg-[var(--color-mint)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <p className="text-[0.8rem] font-bold text-[var(--portal-attention-ink)]">
            Updated August 6
          </p>
          <h2
            id="portal-release-title"
            className="mt-1 text-[1.08rem] font-black text-[var(--color-ink)]"
          >
            Recording calls now starts with one question: what happened?
          </h2>
        </div>
        <Popover
          open={homeOpen}
          onOpenChange={(open, details) => {
            if (open) openHome(details.source !== "keyboard");
            else dismiss(wasClosedFromInside(details));
          }}
        >
          <PopoverTrigger className="release-open-button min-h-12">
            <ReleaseSignal animate={firstOpenMotion} resolved={homeOpen} />
            <span>See what changed</span>
          </PopoverTrigger>
          {/* The announcement goes with its summary; `dismiss` sends focus to the quick reference. */}
          <ReleaseSummary anchor=".portal-release-home" finalFocus="none" />
        </Popover>
      </div>
    </aside>
  );
}

export function PortalReleaseUtility() {
  const { available, dismiss, homeOpen, quickMotion, quickButtonRef, quickOpen, openQuick } =
    usePortalRelease();
  const pathname = usePathname();

  if (!available || (pathname === "/admin" && homeOpen)) return null;

  return (
    <aside
      aria-label="What’s new quick reference"
      data-testid="portal-release-utility"
      className="portal-release-utility"
    >
      <div className="container-x flex min-h-12 items-center justify-end">
        <Popover
          open={quickOpen}
          onOpenChange={(open, details) => {
            if (open) openQuick(details.source !== "keyboard");
            else dismiss(wasClosedFromInside(details));
          }}
        >
          <PopoverTrigger
            ref={quickButtonRef}
            data-animate={quickMotion}
            className="release-quick-button"
          >
            <ReleaseSignal animate={false} resolved compact />
            <span>
              <strong className="font-black">What’s new</strong>
              <span className="ml-2 hidden text-[0.8rem] text-[var(--color-muted-ink)] sm:inline">
                Opened recently
              </span>
            </span>
            <ChevronDown className="release-quick-chevron h-4 w-4 text-[var(--color-teal-ink)]" />
          </PopoverTrigger>
          <ReleaseSummary anchor=".portal-release-utility > .container-x" />
        </Popover>
      </div>
    </aside>
  );
}
