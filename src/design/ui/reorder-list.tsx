"use client";

import { createParts } from "@ui-sdk/react/primitive";

import { reorderList } from "./reorder";

/* A list people put in order (reorder.ts): the list, an item, and the
   handle that drags the item or picks it up from the keyboard. The list's
   children read the order to show. A dragged item wears `data-dragging`
   and follows the pointer by `--drag-y`; a lifted one wears `data-moving`,
   whichever way it was picked up. */

const {
  Root: ReorderList,
  Item: ReorderItem,
  Handle: ReorderHandle,
} = createParts(reorderList, { root: "ul", item: "li", handle: "button" });

export { ReorderHandle, ReorderItem, ReorderList };
