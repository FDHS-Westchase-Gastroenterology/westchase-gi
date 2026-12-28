"use client";

import type { ReactNode } from "react";

import { KeyedPopup, useKeyedPopup } from "./keyed-popup";
import type { PopupChange, PopupHandlers } from "./keyed-popup";

/** A ui-sdk popup's root, with what `useKeyedPopup` follows handed down to its content. */
export function KeyedRoot<
  Props extends { open?: boolean; defaultOpen?: boolean },
  OpenDetails extends PopupChange,
  PayloadDetails extends PopupChange,
>({
  root: Root,
  dialog = false,
  props,
}: {
  root: (props: Props) => ReactNode;
  dialog?: boolean;
  props: Props & PopupHandlers<OpenDetails, PayloadDetails>;
}) {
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
