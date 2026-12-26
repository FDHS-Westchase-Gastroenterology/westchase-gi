"use client";

import { OverlayHost } from "@ui-sdk/react/overlays";
import {
  Toast as ToastPrimitive,
  ToastAction as ToastActionPrimitive,
  ToastClose as ToastClosePrimitive,
  ToastDescription as ToastDescriptionPrimitive,
  ToastTitle as ToastTitlePrimitive,
} from "@ui-sdk/react/toast";
import type { ToastData, ToastType } from "@ui-sdk/react/toast";
import { cn } from "cn";
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRef } from "react";
import type { ReactNode } from "react";

import { Check, X } from "@/design/icons";

/*
 * The staff portal's save feedback: what `toast()` from
 * `@ui-sdk/react/toast` opens from anywhere, painted here. The portal
 * layout mounts the host once, so a result outlives the popover, dialog or
 * page that earned it. The SDK queues, times, announces and swipes; the
 * stack's geometry, paper and motion are ours.
 *
 * - Bottom center: the record card floats over the list, so its result
 *   lands under the eye instead of in a corner. 26rem holds a failure
 *   sentence to two lines.
 * - No colored bar: a save's result is its sentence and its icon.
 * - A toast that offers a way on (Undo, Try again) also carries a close
 *   button, because it stays long enough to be in the way. A success that
 *   offers one is a change that landed with its Undo: it wears the mint
 *   disc and a bold headline (undo-toast.tsx).
 * - Three toasts stack behind the newest and fan out under the pointer or
 *   the keyboard, which Option+T (Alt+T) moves to the newest.
 * - Motion: the spring on arrival, the faster exit on departure, the micro
 *   beat for the icon a result swaps in. Reduced motion keeps the
 *   cross-fade registered in globals.css.
 */
const REGION = [
  "fixed inset-x-0 bottom-[calc(1.5rem+var(--keyboard-inset,0px))] mx-auto overflow-visible",
  "w-[26rem] max-w-[calc(100vw-2rem)] font-sans [--toast-gap:14px]",
  "h-(--toast-front-height)",
  "data-expanded:h-[calc(var(--toast-stack-height)+(var(--toast-count)-1)*var(--toast-gap))]",
];

const TOAST = [
  "absolute inset-x-0 bottom-0 z-[calc(100-var(--toast-index))] h-(--toast-height)",
  "[--toast-y:calc(var(--toast-index)*var(--toast-gap)*-1)]",
  "translate-x-(--toast-swipe-x,0px) translate-y-[calc(var(--toast-y)+var(--toast-swipe-y,0px))]",
  "scale-[calc(1-var(--toast-index)*0.05)]",
  /* Behind the newest, a toast is an edge of paper at the newest one's height. */
  "not-data-front:not-data-expanded:h-(--toast-front-height)",
  "not-data-front:not-data-expanded:*:opacity-0",
  "data-expanded:[--toast-y:calc((var(--toast-offset)+var(--toast-index)*var(--toast-gap))*-1)]",
  "data-expanded:scale-100",
  "flex items-center gap-2.5 rounded-(--radius) border border-border bg-popover py-4 pr-4 pl-[13px]",
  "text-(length:--pt-xs,0.8125rem) wrap-anywhere text-popover-foreground shadow-popover",
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-ink",
  "transition-[translate,scale,opacity,height]",
  "duration-(--motion-spring-duration) ease-(--motion-spring)",
  "*:transition-opacity *:duration-(--motion-micro-duration) *:ease-(--motion-exit)",
  "data-starting-style:opacity-0 data-starting-style:transition-none",
  "data-ending-style:opacity-0",
  "motion-safe:data-front:data-starting-style:[--toast-y:100%]",
  "motion-safe:data-front:data-ending-style:[--toast-y:100%]",
  "data-ending-style:duration-(--motion-exit-duration) data-ending-style:ease-(--motion-exit)",
  "data-swiping:transition-none",
];

const PILL = [
  "border border-line-2 bg-white text-ink",
  "transition-[background-color,scale] duration-(--motion-micro-duration) ease-(--motion-exit)",
  "hover:bg-mint-50 active:scale-[0.98]",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-ink",
];

const MARKS: Readonly<Record<ToastType, LucideIcon | null>> = {
  default: null,
  success: CircleCheckIcon,
  info: InfoIcon,
  warning: TriangleAlertIcon,
  error: OctagonXIcon,
  loading: Loader2Icon,
};

function ToastMark({ type }: Readonly<{ type: ToastType }>) {
  const Mark = MARKS[type];
  if (Mark === null) return null;
  return (
    <Mark
      key={type}
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 transition-[opacity,scale] starting:scale-80 starting:opacity-0",
        type === "loading" && "animate-spin",
      )}
    />
  );
}

function PortalToast({ toast }: Readonly<{ toast: ToastData<ReactNode> }>) {
  const { action, type } = toast;
  const undoable = type === "success" && action !== undefined;
  const toastRef = useRef<HTMLLIElement>(null);
  return (
    <ToastPrimitive ref={toastRef} className={cn(TOAST, undoable && "gap-3 py-3 pr-3 pl-3.5")}>
      {undoable ? (
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-full bg-mint-500 text-white"
        >
          <Check width={16} height={16} />
        </span>
      ) : (
        <ToastMark type={type} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <ToastTitlePrimitive
          className={undoable ? "leading-snug font-bold text-ink" : "leading-normal font-medium"}
        />
        <ToastDescriptionPrimitive
          className={undoable ? "leading-snug text-muted-ink" : "leading-[1.4] text-body"}
        />
      </div>
      {action !== undefined && (
        <>
          <ToastActionPrimitive
            /* An answer takes the button away; a keyboard on it stays on the toast. */
            ref={(button) => () => {
              if (button !== null && button === document.activeElement) toastRef.current?.focus();
            }}
            className={cn(PILL, "h-8 shrink-0 rounded-full px-3.5 text-[0.8125rem] font-bold")}
          >
            {/* Only Undo keeps its toast waiting for an answer. */}
            {({ pending }) => <>{pending ? "Undoing…" : action.label}</>}
          </ToastActionPrimitive>
          <ToastClosePrimitive
            aria-label="Close"
            className={cn(
              PILL,
              "absolute top-0 left-0 grid size-5 -translate-[35%] place-items-center rounded-full",
              "before:absolute before:-inset-2",
            )}
          >
            <X width={12} height={12} aria-hidden="true" />
          </ToastClosePrimitive>
        </>
      )}
    </ToastPrimitive>
  );
}

/** Renders the toasts opened from anywhere in the portal. Mounted once, in the portal layout. */
export function PortalOverlays() {
  return (
    <OverlayHost
      toast={{
        className: cn(REGION),
        shortcut: "alt+t",
        children: (toast) => <PortalToast toast={toast} />,
      }}
    />
  );
}
