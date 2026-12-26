import { createChange, createReorder, definePrimitive, elements } from "@ui-sdk/core";
import type { ChangeDetails, ReorderDraft, ReorderMessage } from "@ui-sdk/core";
import { flushSync } from "react-dom";

import { base } from "@/design/motion";

/* The behavior of a list people put in order, built on the ui-sdk's
   createReorder: drag an item by its handle, or pick it up there with
   Space, move it with the arrows, drop it with Space, put it back with
   Escape. The list shows each step; the owner hears once, on the drop. */

type ReorderChange = ChangeDetails<"drag" | "move-key" | "imperative"> & {
  /** The item that moved. */
  readonly key: string;
};

interface ReorderListOptions {
  /** The items' keys, in order. */
  readonly value: string[];
  readonly onValueChange?: (value: string[], details: ReorderChange) => void;
  /** What a screen reader hears at each step. */
  readonly message?: (message: ReorderMessage) => string;
  /** What a screen reader calls an item. */
  readonly label?: (key: string) => string | undefined;
}

interface ReorderListState {
  readonly value: string[];
  readonly moving: ReorderDraft | null;
}

interface Item {
  readonly el: HTMLElement;
  readonly key: string;
}

const GLIDE = "wgi-reorder-glide";

/** Moves every item from where it was to where the change put it. The one
    under the pointer follows the pointer until it is let go. */
function glide(items: () => Item[], commit: () => void): void {
  const before = new Map(items().map(({ key, el }) => [key, el.getBoundingClientRect().top]));
  flushSync(commit);
  const settled = items().filter(({ el }) => !el.hasAttribute("data-dragging"));
  for (const { el } of settled)
    for (const animation of el.getAnimations()) if (animation.id === GLIDE) animation.cancel();
  const after = settled.map(({ key, el }) => ({ key, el, top: el.getBoundingClientRect().top }));
  for (const { key, el, top } of after) {
    const by = (before.get(key) ?? top) - top;
    if (by !== 0)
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
        /* The keyboard's steps, and every step under reduced motion, show at once. */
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

export { reorderList };
