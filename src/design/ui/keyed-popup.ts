"use client";

import type { ChangeSource } from "@ui-sdk/core";
import { createContext, use, useState } from "react";

/* What the popup wrappers share: whether the last move skips its motion.
   A popup the keyboard opened, moved or closed appears and leaves at once,
   and so does one the app opened: for a shortcut key, or by pressing the
   trigger focus arrived on (follow-focus.ts), a press with no pointer
   behind it. Its content wears `data-instant`, which every recipe's `wgi`
   motion answers. One the pointer opened animates. The ui-sdk reports who
   acted on each change (`details.source`) and leaves the mark to us. */

const KeyedPopup = createContext(false);

interface PopupChange {
  readonly canceled: boolean;
  readonly source: ChangeSource;
}

interface PopupHandlers<OpenDetails extends PopupChange, PayloadDetails extends PopupChange> {
  readonly onOpenChange?: ((open: boolean, details: OpenDetails) => void) | undefined;
  readonly onOpenChangeComplete?: ((open: boolean) => void) | undefined;
  readonly onPayloadChange?: ((payload: unknown, details: PayloadDetails) => void) | undefined;
}

/** Follows a popup root's changes; `handlers` go on the root in place of the consumer's own. */
export function useKeyedPopup<OpenDetails extends PopupChange, PayloadDetails extends PopupChange>({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
}: PopupHandlers<OpenDetails, PayloadDetails>) {
  const [keyed, setKeyed] = useState(false);
  const follow = ({ canceled, source }: PopupChange, open: boolean) => {
    /* The app closing a popup leaves it the way it came. */
    if (canceled || (source === "programmatic" && !open)) return;
    setKeyed(source !== "mouse" && source !== "pen" && source !== "touch");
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
