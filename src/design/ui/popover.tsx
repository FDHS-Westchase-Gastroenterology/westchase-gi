"use client";

import {
  Popover as PopoverPrimitive,
  PopoverArrow as PopoverArrowPrimitive,
  PopoverClose as PopoverClosePrimitive,
  PopoverContent as PopoverContentPrimitive,
  PopoverTitle as PopoverTitlePrimitive,
  PopoverTrigger as PopoverTriggerPrimitive,
} from "@ui-sdk/react/popover";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { KeyedPopup, useInstant, useKeyedPopup } from "./keyed-popup";

/*
 * A popover: a panel read or used beside the control that opened it — the
 * Schedule's keyboard shortcuts list (issue #351), the staff home's filter
 * editors and record card, the booking month's day, the month's day
 * preview and the week's appointment card (issue #360). The ui-sdk Popover
 * in the portal's paint. It renders where it is written, in the top layer,
 * so it stands above a dialog it was opened from; it flips and then shifts
 * to stay in the viewport. One popover served by many triggers takes a
 * controller from controllers.ts. A list of commands is a menu, and a
 * label is a tooltip.
 *
 * Paint is an axis:
 * - `paper` (default): white on a 1px line edge, 16px corners and the
 *   popover shadow, in body ink.
 * - `card`: the staff home's card (Figma 76:1005): 8px corners, a hairline
 *   in the list rule, the list surface and its lift, each read through the
 *   surface's --wgi-* paint when one is in scope. A consumer's own class
 *   restates width, corners, inset or shadow where its frame differs.
 * Width and inset belong to the consumer, which knows its content.
 *
 * Motion is its own axis. `wgi` (default): the popover temperament — grows from the
 * trigger at scale(0.95) with opacity on the staff home's base beat and
 * leaves on the fast one, both on --motion-standard; `data-instant` (the
 * keyboard acted, keyed-popup) skips it. `none` is for a popover opened by
 * a shortcut key or by focus, which appears and leaves at once. Reduced
 * motion: no travel, and the cross-fade registered in globals.css.
 */
const popoverVariants = cva(["overflow-visible outline-none"], {
  variants: {
    paint: {
      paper: "rounded-[16px] border border-slate-200 bg-white text-body shadow-popover",
      card: [
        "rounded-[8px] border border-(--wgi-rule,var(--color-line-2))",
        "bg-(--wgi-surface,var(--portal-surface)) text-body",
        "shadow-(--wgi-card-shadow,var(--shadow-popover))",
      ],
    },
    motion: {
      wgi: [
        /* The transform property, not Tailwind's `scale`: a surface that
           restates its transition (the record card yielding to the sheet)
           names transform. */
        "origin-(--transform-origin) transition-[transform,opacity]",
        "duration-(--motion-base-duration) ease-(--motion-standard)",
        "data-starting-style:[transform:scale(0.95)] data-starting-style:opacity-0",
        "data-ending-style:[transform:scale(0.95)] data-ending-style:opacity-0",
        "data-ending-style:duration-(--motion-fast-duration)",
        "motion-reduce:data-starting-style:[transform:none]",
        "motion-reduce:data-ending-style:[transform:none]",
        "data-instant:duration-0",
      ],
      none: "",
    },
  },
  defaultVariants: {
    paint: "paper",
    motion: "wgi",
  },
});

function Popover({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
  ...props
}: ComponentProps<typeof PopoverPrimitive>) {
  const { keyed, handlers } = useKeyedPopup({
    onOpenChange,
    onOpenChangeComplete,
    onPayloadChange,
  });
  return (
    <KeyedPopup value={keyed}>
      <PopoverPrimitive {...props} {...handlers} />
    </KeyedPopup>
  );
}

function PopoverTrigger(props: ComponentProps<typeof PopoverTriggerPrimitive>) {
  return <PopoverTriggerPrimitive {...props} />;
}

/** `children` may read the payload of the trigger that opened a shared popover. */
function PopoverContent<Payload = unknown>({
  className,
  paint = "paper",
  motion = "wgi",
  sideOffset = 8,
  collisionPadding = 12,
  ...props
}: ComponentProps<typeof PopoverContentPrimitive<Payload>> & VariantProps<typeof popoverVariants>) {
  const instant = useInstant();
  return (
    <PopoverContentPrimitive<Payload>
      data-paint={paint}
      data-motion={motion}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(popoverVariants({ paint, motion }), className)}
      {...instant}
      {...props}
    />
  );
}

/* The arrow points at the source: a square on its point in the popup's own
   fill and hairline, its inner half covering the popup's edge so the two
   read as one. A frame that draws it larger sets --arrow-size. */
function PopoverArrow({ className, ...props }: ComponentProps<typeof PopoverArrowPrimitive>) {
  return (
    <PopoverArrowPrimitive
      className={cn(
        "size-(--arrow-size) rotate-45 border border-inherit bg-inherit",
        "[--arrow-out:calc(-0.5*var(--arrow-size)-1px)] [--arrow-size:10px]",
        "data-[side=bottom]:top-(--arrow-out) data-[side=bottom]:border-r-transparent data-[side=bottom]:border-b-transparent",
        "data-[side=top]:bottom-(--arrow-out) data-[side=top]:border-t-transparent data-[side=top]:border-l-transparent",
        "data-[side=right]:left-(--arrow-out) data-[side=right]:border-t-transparent data-[side=right]:border-r-transparent",
        "data-[side=left]:right-(--arrow-out) data-[side=left]:border-b-transparent data-[side=left]:border-l-transparent",
        className,
      )}
      {...props}
    />
  );
}

function PopoverTitle({ className, ...props }: ComponentProps<typeof PopoverTitlePrimitive>) {
  return (
    <PopoverTitlePrimitive
      className={cn("m-0 font-sans text-[1rem] leading-[22px] font-bold text-ink", className)}
      {...props}
    />
  );
}

function PopoverClose(props: ComponentProps<typeof PopoverClosePrimitive>) {
  return <PopoverClosePrimitive {...props} />;
}

export { Popover, PopoverArrow, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger };
