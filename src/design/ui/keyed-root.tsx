"use client";

import type { ReactNode } from "react";

import { displayNameOf } from "./classed";
import { KeyedPopup, useKeyedPopup } from "./keyed-popup";
import type { PopupChange, PopupHandlers } from "./keyed-popup";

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
