"use client";

import type { ChangeSource } from "@ui-sdk/core";
import type { ClassValue } from "cn";
import { createContext, createElement, use, useState } from "react";
import type { ReactNode } from "react";

import { displayNameOf, mergeClass } from "./classed";
import type { StateClass } from "./classed";

/* What the popup wrappers share: whether the last move skips its motion.
   A popup the keyboard opened, moved or closed appears and leaves at once,
   and so does one the app opened without a pointer event behind it. Its
   content wears `data-instant`, which every popup recipe's motion answers. */

export const KeyedPopup = createContext(false);

/** Shared popover-temperament arrival/departure motion for Menu, Popover, NavigationMenu and Tooltip. */
export const POPUP_MOTION = [
  "origin-(--transform-origin) transition-[transform,opacity]",
  "duration-(--motion-base-duration) ease-(--motion-standard)",
  "data-starting-style:[transform:scale(0.95)] data-starting-style:opacity-0",
  "data-ending-style:[transform:scale(0.95)] data-ending-style:opacity-0",
  "data-ending-style:duration-(--motion-fast-duration)",
  "motion-reduce:data-starting-style:[transform:none]",
  "motion-reduce:data-ending-style:[transform:none]",
  "data-instant:duration-0",
];

export interface PopupChange {
  readonly canceled: boolean;
  readonly source: ChangeSource;
  readonly event?: Event;
}

function isKeyed({ source, event }: PopupChange): boolean {
  if (source === "programmatic" && event instanceof UIEvent) return event.detail === 0;
  return source !== "mouse" && source !== "pen" && source !== "touch";
}

function openedByKeyboard(): boolean {
  return (
    typeof document !== "undefined" && document.activeElement?.matches(":focus-visible") === true
  );
}

export interface PopupHandlers<
  OpenDetails extends PopupChange,
  PayloadDetails extends PopupChange,
> {
  readonly onOpenChange?: ((open: boolean, details: OpenDetails) => void) | undefined;
  readonly onOpenChangeComplete?: ((open: boolean) => void) | undefined;
  readonly onPayloadChange?: ((payload: unknown, details: PayloadDetails) => void) | undefined;
}

/** Follows a popup root's changes; `handlers` go on the root in place of the consumer's own. */
export function useKeyedPopup<OpenDetails extends PopupChange, PayloadDetails extends PopupChange>(
  {
    onOpenChange,
    onOpenChangeComplete,
    onPayloadChange,
  }: PopupHandlers<OpenDetails, PayloadDetails>,
  dialog?: Readonly<{ mountedOpen: boolean }>,
) {
  const [keyed, setKeyed] = useState(() => dialog?.mountedOpen === true && openedByKeyboard());
  const follow = (change: PopupChange, open: boolean) => {
    if (change.canceled) return;
    const unasked = change.source === "programmatic" && change.event === undefined;
    if (unasked && !open) return;
    setKeyed(unasked && dialog !== undefined ? openedByKeyboard() : isKeyed(change));
  };
  return {
    keyed,
    handlers: {
      onOpenChange: (open: boolean, details: OpenDetails) => {
        onOpenChange?.(open, details);
        follow(details, open);
      },
      onOpenChangeComplete: (open: boolean) => {
        if (!open) setKeyed(false);
        onOpenChangeComplete?.(open);
      },
      onPayloadChange: (payload: unknown, details: PayloadDetails) => {
        onPayloadChange?.(payload, details);
        follow(details, true);
      },
    },
  };
}

/** The mark for a popup's content: present only when it appears or leaves at once. */
export function useInstant(): { "data-instant"?: "" } {
  return use(KeyedPopup) ? { "data-instant": "" } : {};
}

/** Wraps a ui-sdk popup root so its content reads the keyed state from `useKeyedPopup`. */
export function keyedRoot<
  Props extends { open?: boolean; defaultOpen?: boolean },
  OpenDetails extends PopupChange,
  PayloadDetails extends PopupChange,
>(
  Root: (props: Props & PopupHandlers<OpenDetails, PayloadDetails>) => ReactNode,
  options?: { readonly dialog?: boolean },
) {
  const dialog = options?.dialog ?? false;
  function KeyedRoot(props: Props & PopupHandlers<OpenDetails, PayloadDetails>) {
    const { keyed, handlers } = useKeyedPopup(
      props,
      dialog ? { mountedOpen: props.open ?? props.defaultOpen ?? false } : undefined,
    );
    return (
      <KeyedPopup value={keyed}>
        <Root {...props} {...handlers} />
      </KeyedPopup>
    );
  }
  Object.defineProperty(KeyedRoot, "displayName", { value: displayNameOf(Root, "KeyedRoot") });
  return KeyedRoot;
}

/** Wraps a popup part with `useInstant()`, optional default props, and merged classes. */
export function keyedPart<Props extends { className?: ClassValue | StateClass }>(
  Part: (props: Props) => ReactNode,
  classes?: ClassValue,
  defaults?: NoInfer<Partial<Props>>,
) {
  function KeyedPart(props: Props) {
    const instant = useInstant();
    const merged = { ...defaults, ...props };
    return createElement(Part, {
      ...instant,
      ...merged,
      ...(classes === undefined ? {} : { className: mergeClass(classes, merged.className) }),
    });
  }
  Object.defineProperty(KeyedPart, "displayName", { value: displayNameOf(Part, "KeyedPart") });
  return KeyedPart;
}
