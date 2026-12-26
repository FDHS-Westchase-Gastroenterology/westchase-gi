"use client";

import {
  ScrollAreaContent,
  ScrollArea as ScrollAreaPrimitive,
  ScrollAreaScrollbar as ScrollAreaScrollbarPrimitive,
  ScrollAreaThumb as ScrollAreaThumbPrimitive,
  ScrollAreaViewport as ScrollAreaViewportPrimitive,
} from "@ui-sdk/react/scroll-area";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk ScrollArea: the browser scrolls, and the rail is drawn to match.
 * The viewport is its own part because a consumer needs the real scrolling
 * element: an accessible name, keyboard focus, a scroll listener, and
 * `scrollTop` resets.
 *
 * The thumb is a pure function of the scroll position: nothing in script
 * gives it a spring or a clock, and nothing transitions its geometry. The
 * browser owns overscroll. The consumer's CSS owns the thumb's color and its
 * tint, from `data-scrolling`, `data-hovering` and `data-dragging`.
 */
function ScrollArea({ className, ...props }: ComponentProps<typeof ScrollAreaPrimitive>) {
  return <ScrollAreaPrimitive type="auto" className={cn("relative", className)} {...props} />;
}

function ScrollAreaViewport({
  className,
  ...props
}: ComponentProps<typeof ScrollAreaViewportPrimitive>) {
  return (
    <ScrollAreaViewportPrimitive
      className={cn(
        "size-full rounded-[inherit] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1",
        className,
      )}
      {...props}
    />
  );
}

/* A wheel over the rail stays in the list at either end, the way the
   viewport's `overscroll-behavior: contain` keeps one over the rows. Native
   and non-passive, because React registers wheel passively, so the recipe
   owns the rail's ref. */
function preventChaining(event: WheelEvent): void {
  if (!event.ctrlKey) event.preventDefault();
}

function containWheel(rail: HTMLDivElement | null): (() => void) | undefined {
  if (rail === null) return undefined;
  rail.addEventListener("wheel", preventChaining, { passive: false });
  return () => {
    rail.removeEventListener("wheel", preventChaining);
  };
}

function ScrollAreaScrollbar({
  className,
  ...props
}: Omit<ComponentProps<typeof ScrollAreaScrollbarPrimitive>, "ref">) {
  return (
    <ScrollAreaScrollbarPrimitive
      ref={containWheel}
      className={cn(
        "flex touch-none select-none data-[orientation=horizontal]:h-2.5 data-[orientation=horizontal]:flex-col data-[orientation=vertical]:h-full data-[orientation=vertical]:w-2.5",
        className,
      )}
      {...props}
    />
  );
}

function ScrollAreaThumb({ className, ...props }: ComponentProps<typeof ScrollAreaThumbPrimitive>) {
  return (
    <ScrollAreaThumbPrimitive
      className={cn("relative flex-1 rounded-full bg-border", className)}
      {...props}
    />
  );
}

export { ScrollArea, ScrollAreaContent, ScrollAreaScrollbar, ScrollAreaThumb, ScrollAreaViewport };
