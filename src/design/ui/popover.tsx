"use client";

import {
  Popover as PopoverPrimitive,
  PopoverArrow as PopoverArrowPrimitive,
  PopoverClose,
  PopoverContent as PopoverContentPrimitive,
  PopoverTitle as PopoverTitlePrimitive,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { classed } from "./classed";
import { POPUP_MOTION, keyedRoot, useInstant } from "./keyed-popup";

/* Top-layer popover with `paper` / `card` paint and `wgi` / `none` motion axes. */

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
      wgi: POPUP_MOTION,
      none: "",
    },
  },
  defaultVariants: {
    paint: "paper",
    motion: "wgi",
  },
});

const Popover = keyedRoot(PopoverPrimitive);

function PopoverContent<Payload = unknown>({
  className,
  paint = "paper",
  motion = "wgi",
  sideOffset = 8,
  collisionPadding = 12,
  ...props
}: ComponentProps<typeof PopoverContentPrimitive<Payload>> & VariantProps<typeof popoverVariants>) {
  return (
    <PopoverContentPrimitive<Payload>
      data-paint={paint}
      data-motion={motion}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(popoverVariants({ paint, motion }), className)}
      {...useInstant()}
      {...props}
    />
  );
}

const PopoverArrow = classed(PopoverArrowPrimitive, [
  "size-(--arrow-size) rotate-45 border border-inherit bg-inherit",
  "[--arrow-out:calc(-0.5*var(--arrow-size)-1px)] [--arrow-size:10px]",
  "data-[side=bottom]:top-(--arrow-out) data-[side=bottom]:border-r-transparent data-[side=bottom]:border-b-transparent",
  "data-[side=top]:bottom-(--arrow-out) data-[side=top]:border-t-transparent data-[side=top]:border-l-transparent",
  "data-[side=right]:left-(--arrow-out) data-[side=right]:border-t-transparent data-[side=right]:border-r-transparent",
  "data-[side=left]:right-(--arrow-out) data-[side=left]:border-b-transparent data-[side=left]:border-l-transparent",
]);

const PopoverTitle = classed(
  PopoverTitlePrimitive,
  "m-0 font-sans text-[1rem] leading-[22px] font-bold text-ink",
);

export { Popover, PopoverArrow, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger };
