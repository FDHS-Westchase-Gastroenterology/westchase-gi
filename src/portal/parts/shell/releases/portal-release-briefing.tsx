"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, startTransition, use, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, CSSProperties, ReactNode, RefObject } from "react";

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
import { recordPortalReleaseAction } from "@/domains/releases/actions";
import { PORTAL_RELEASE_BRIEFING } from "@/domains/releases/contract";
import type { PortalReleaseState as PortalReleaseViewState } from "@/domains/releases/contract";
import type { PortalReleaseStep } from "@/domains/releases/server/release-briefing";

interface PortalReleaseContextValue {
  readonly available: boolean;
  readonly announcementVisible: boolean;
  readonly panel: Readonly<{ kind: "home" | "quick"; animate: boolean }> | null;
  readonly busy: "action" | "guide" | null;
  readonly actionError: string | null;
  readonly quickButtonRef: RefObject<HTMLButtonElement | null>;
  readonly openPanel: (kind: "home" | "quick", animate: boolean) => void;
  readonly dismiss: (refocus: boolean) => void;
  readonly acknowledge: () => void;
  readonly hide: () => void;
  readonly openGuide: () => void;
}

const OPEN_NOT_SAVED =
  "The update is open, but the portal could not save that preference. It may appear as new again later.";

const PortalReleaseContext = createContext<PortalReleaseContextValue | null>(null);

function usePortalRelease(): PortalReleaseContextValue {
  const context = use(PortalReleaseContext);
  if (!context) throw new Error("Portal release briefing must be rendered inside its provider.");
  return context;
}

export function PortalReleaseProvider({
  children,
  eligible,
  initialState,
}: Readonly<{
  children: ReactNode;
  eligible: boolean;
  initialState: PortalReleaseViewState;
}>) {
  const pathname = usePathname();
  const router = useRouter();
  const [available, setAvailable] = useState(initialState.status === "available");
  const [panel, setPanel] = useState<PortalReleaseContextValue["panel"]>(null);
  const [hidden, setHidden] = useState(
    !eligible ||
      initialState.status === "hidden" ||
      initialState.status === "expired" ||
      initialState.status === "unavailable",
  );
  const [busy, setBusy] = useState<"action" | "guide" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const quickButtonRef = useRef<HTMLButtonElement>(null);
  const previousPathname = useRef(pathname);

  useEffect(() => {
    if (previousPathname.current === pathname) return undefined;
    previousPathname.current = pathname;
    const frame = requestAnimationFrame(() => {
      setPanel((current) =>
        current === null || current.kind === "quick" || pathname !== "/admin" ? null : current,
      );
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [pathname]);

  const value = useMemo<PortalReleaseContextValue>(() => {
    function runAction(
      step: PortalReleaseStep,
      failureMessage: string,
      settled?: (ok: boolean) => void,
    ) {
      setActionError(null);
      startTransition(async () => {
        const ok = await recordPortalReleaseAction(step, PORTAL_RELEASE_BRIEFING.id).then(
          (result) => result.ok,
          () => false,
        );
        setActionError(ok ? null : failureMessage);
        settled?.(ok);
      });
    }

    function commitPreference(
      step: PortalReleaseStep,
      failureMessage: string,
      onSuccess: () => void,
    ) {
      setBusy("action");
      runAction(step, failureMessage, (ok) => {
        setBusy(null);
        if (!ok) return;
        setPanel(null);
        onSuccess();
      });
    }

    return {
      available: available && !hidden,
      announcementVisible: eligible && initialState.status === "unseen" && !available && !hidden,
      panel,
      busy,
      actionError,
      quickButtonRef,
      openPanel(kind, animate) {
        if (kind === "home") setAvailable(true);
        setPanel({ kind, animate });
        runAction("open", OPEN_NOT_SAVED);
      },
      dismiss(refocus) {
        setPanel(null);
        runAction("dismiss", "The summary closed, but the portal could not record that dismissal.");
        if (refocus) requestAnimationFrame(() => quickButtonRef.current?.focus());
      },
      acknowledge() {
        commitPreference(
          "acknowledge",
          "The portal could not save that preference. The update will stay available so nothing is lost.",
          () => {
            requestAnimationFrame(() => quickButtonRef.current?.focus());
          },
        );
      },
      hide() {
        commitPreference(
          "hide",
          "The portal could not hide the update. It will remain available so the preference is not misrepresented.",
          () => {
            setHidden(true);
          },
        );
      },
      openGuide() {
        setBusy("guide");
        runAction(
          "guide",
          "The guide is opening, but the portal could not record that selection.",
          () => {
            setBusy(null);
            router.push(PORTAL_RELEASE_BRIEFING.guideHref);
          },
        );
      },
    };
  }, [actionError, available, busy, eligible, hidden, initialState.status, panel, router]);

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

function ReleaseSummary({
  anchor,
  finalFocus,
}: Readonly<Pick<ComponentProps<typeof PopoverContent>, "anchor" | "finalFocus">>) {
  const { acknowledge, actionError, busy, hide, openGuide } = usePortalRelease();
  const actionPending = busy === "action";
  const guidePending = busy === "guide";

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
          const style: CSSProperties & Record<`--${string}`, string> = {
            "--release-row": String(index),
          };
          return (
            <div
              key={term}
              className="release-summary__row grid gap-1 py-3 sm:grid-cols-[10rem_1fr] sm:gap-4"
              style={style}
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
        <Button type="button" variant="outline" onClick={openGuide} disabled={guidePending}>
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

const wasClosedFromInside = (details: Readonly<ChangeDetails<PopoverOpenChangeReason>>) =>
  details.reason !== "outside-press" && details.reason !== "focus-out";

export function PortalReleaseHomeAnnouncement() {
  const { dismiss, openPanel, panel, announcementVisible } = usePortalRelease();
  const homeOpen = panel?.kind === "home";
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
            if (open) openPanel("home", details.source !== "keyboard");
            else dismiss(wasClosedFromInside(details));
          }}
        >
          <PopoverTrigger className="release-open-button min-h-12">
            <ReleaseSignal animate={panel?.animate ?? true} resolved={homeOpen} />
            <span>See what changed</span>
          </PopoverTrigger>
          <ReleaseSummary anchor=".portal-release-home" finalFocus="none" />
        </Popover>
      </div>
    </aside>
  );
}

export function PortalReleaseUtility() {
  const { available, dismiss, openPanel, panel, quickButtonRef } = usePortalRelease();
  const pathname = usePathname();
  const quickOpen = panel?.kind === "quick";
  if (!available || (pathname === "/admin" && panel?.kind === "home")) return null;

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
            if (open) openPanel("quick", details.source !== "keyboard");
            else dismiss(wasClosedFromInside(details));
          }}
        >
          <PopoverTrigger
            ref={quickButtonRef}
            data-animate={quickOpen ? panel.animate : true}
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
