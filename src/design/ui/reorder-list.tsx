"use client";

import { createChange, createReorder, definePrimitive, elements } from "@ui-sdk/core";
import type { ChangeDetails, ReorderDraft, ReorderMessage } from "@ui-sdk/core";
import { createParts } from "@ui-sdk/react/primitive";
import { flushSync } from "react-dom";

import { base } from "@/design/motion";

/* Reorderable list built on @ui-sdk/core createReorder: pointer drag or Space+Arrow keyboard
   reordering, gliding settled siblings into place on pointer drops. */

type ReorderChange = ChangeDetails<"drag" | "move-key" | "imperative"> & { readonly key: string };

interface ReorderListOptions {
  readonly value: string[];
  readonly onValueChange?: (value: string[], details: ReorderChange) => void;
  readonly message?: (message: ReorderMessage) => string;
  readonly label?: (key: string) => string | undefined;
}

interface ReorderListState {
  readonly value: string[];
  readonly moving: ReorderDraft | null;
}

const GLIDE = "wgi-reorder-glide";

function glide(
  items: () => readonly { readonly el: HTMLElement; readonly key: string }[],
  commit: () => void,
) {
  const before = new Map(items().map(({ key, el }) => [key, el.getBoundingClientRect().top]));
  flushSync(commit);
  const settled = items().filter(({ el }) => !el.hasAttribute("data-dragging"));
  for (const { el } of settled) {
    for (const animation of el.getAnimations()) if (animation.id === GLIDE) animation.cancel();
  }
  for (const { key, el } of settled) {
    const top = el.getBoundingClientRect().top;
    const by = (before.get(key) ?? top) - top;
    if (by !== 0) {
      el.animate(
        { transform: [`translateY(${String(by)}px)`, "none"] },
        {
          id: GLIDE,
          duration: base.duration * 1000,
          easing: `cubic-bezier(${base.ease.join(",")})`,
        },
      );
    }
  }
}

const reorderList = definePrimitive({
  name: "reorder-list",
  options: { value: "value", onValueChange: "callback", message: "action", label: "action" },
  controlled: ["value"],
  state: ({ value }: ReorderListOptions): ReorderListState => ({ value, moving: null }),
  sync: ({ value }) => ({ value }),
  api: (context) => {
    const change = createChange(context);
    return {
      reorder: createReorder<ReorderListState>(context, {
        slot: "item",
        key: "value",
        draft: "moving",
        set: (value, details) =>
          change("value", value, { ...details, key: context.store.get().moving?.key }),
        label: (key) => context.options().label?.(key),
        message: (message) => context.options().message?.(message) ?? message.label,
        step(commit) {
          const held = context.store.get().moving?.pointer === true;
          if (!held || matchMedia("(prefers-reduced-motion: reduce)").matches) commit();
          else glide(() => elements(context, "item"), commit);
        },
      }),
    };
  },
  slots: (slot) => ({
    root: slot<object, { order: string[] }>({
      state: (state, { api }) => ({ order: api.reorder.order(state) }),
    }),
    item: slot<{ value: string }, { moving: boolean }>({
      props: { value: "string" },
      state: (state, { api, key }) => ({ moving: api.reorder.moving(state, key) }),
      attrs: (state, { api, key }) => ({
        "data-moving": api.reorder.moving(state, key) ? "" : undefined,
        "data-dragging": api.reorder.dragging(state, key) ? "" : undefined,
      }),
      bind: (el, part) => part.api.reorder.bind(el, part),
    }),
    handle: slot<{ value: string }>({
      props: { value: "string" },
      attrs: (state, { api, key }) => ({
        type: "button",
        "aria-pressed": String(api.reorder.moving(state, key)),
      }),
      on: {
        keydown: (event, { api, key }) => {
          api.reorder.keydown(event, key);
        },
        pointerdown: (event, { api, key }) => {
          api.reorder.pointerdown(event, key);
        },
      },
    }),
  }),
});

export const {
  Root: ReorderList,
  Item: ReorderItem,
  Handle: ReorderHandle,
} = createParts(reorderList, { root: "ul", item: "li", handle: "button" });
