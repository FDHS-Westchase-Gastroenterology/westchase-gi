import type { PointerEvent } from "react";

import type { VirtualAnchor } from "@/design/ui/controllers";

/** An anchor as wide as the element last pointed at, level with the pointer. */
export function createLevelAnchor() {
  let element: Element | null = null;
  let top = 0;
  const anchor: VirtualAnchor = {
    getBoundingClientRect: () => {
      const rect = element?.getBoundingClientRect() ?? new DOMRect();
      return new DOMRect(rect.left, top, rect.width, 0);
    },
  };
  return {
    anchor,
    follow: (event: PointerEvent<HTMLElement>) => {
      element = event.currentTarget;
      top = event.clientY;
    },
  };
}
