"use client";

import type { ChangeSource } from "@ui-sdk/core";
import { createContext, use, useState } from "react";

/* What the popup wrappers share: whether the last move skips its motion.
   A popup the keyboard opened, moved or closed appears and leaves at once,
   and so does one the app opened: for a shortcut key, or by pressing the
   trigger focus arrived on (follow-focus.ts), a press with no pointer
   behind it. Its content wears `data-instant`, which every recipe's `wgi`
   motion answers. One the pointer opened animates. The ui-sdk reports who
   acted on each change (`details.source`) and leaves the mark to us. A
   controller call that passes the event behind it moves as that event did. */

const KeyedPopup = createContext(false);

export interface PopupChange {
  readonly canceled: boolean;
  readonly source: ChangeSource;
  readonly event?: Event;
}

/** Whether no pointer was behind a change. A click the keyboard made has no detail. */
function isKeyed({ source, event }: PopupChange): boolean {
  if (source === "programmatic" && event instanceof UIEvent) return event.detail === 0;
  return source !== "mouse" && source !== "pen" && source !== "touch";
}

/** Whether the keyboard asked for what is about to appear: its ring is on what it pressed. */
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

/** Follows a popup root's changes; `handlers` go on the root in place of the consumer's own.
    A `dialog` is often opened by the app for a press elsewhere (a menu row, a `confirm()`), or
    mounted open, so with no event to go by it reads how it was asked for. */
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
    /* The app closing a popup on its own leaves it the way it came. */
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

export { KeyedPopup };
