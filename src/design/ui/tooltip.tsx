"use client";

import {
  Tooltip as TooltipPrimitive,
  TooltipArrow as TooltipArrowPrimitive,
  TooltipContent as TooltipContentPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
} from "@ui-sdk/react/tooltip";
import type { TooltipContentState } from "@ui-sdk/react/tooltip";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

import { KeyedPopup, useInstant, useKeyedPopup } from "./keyed-popup";

/*
 * A tooltip: a short label for a control that cannot say it itself, such
 * as why it is unavailable. The ui-sdk Tooltip in the portal's paint. It
 * never holds anything to press; a preview that is read beside its source
 * is a popover.
 *
 * Paper: the navy-900 surface with white Lato at 13px, 6px corners and an
 * arrow of the same paint pointing at the trigger. It renders beside its
 * trigger, in the top layer.
 *
 * Motion is its own axis. `wgi` (default): the popover temperament — grows from the
 * trigger's side at scale(0.95) with opacity on the staff home's base beat
 * and leaves on the fast one, both on --motion-standard. `data-instant`
 * skips it: the ui-sdk sets it when one tooltip follows another, and
 * keyed-popup when the keyboard acted. Reduced motion: the blanket reset
 * in globals.css, so it appears and leaves at once.
 */
const tooltipVariants = cva(
  [
    // Geometry: a hugging label, never wider than a short sentence
    "w-fit max-w-xs overflow-visible rounded-[6px] px-2.5 py-1.5",
    // Paper: navy-900 with white Lato at 13px
    "bg-navy-900 font-sans text-[0.8125rem] leading-[1.125rem] font-normal text-white",
    "shadow-[0_4px_10px_rgb(16_20_58/0.18)]",
  ],
  {
    variants: {
      motion: {
        wgi: [
          "origin-(--transform-origin) transition-[transform,opacity]",
          "duration-(--motion-base-duration) ease-(--motion-standard)",
          "data-starting-style:[transform:scale(0.95)] data-starting-style:opacity-0",
          "data-ending-style:[transform:scale(0.95)] data-ending-style:opacity-0",
          "data-ending-style:duration-(--motion-fast-duration)",
          "data-instant:duration-0",
        ],
        none: "",
      },
    },
    defaultVariants: {
      motion: "wgi",
    },
  },
);

const arrowVariants = [
  "size-2 rotate-45 rounded-[1px] bg-navy-900",
  "data-[side=top]:-bottom-1 data-[side=bottom]:-top-1",
  "data-[side=left]:-right-1 data-[side=right]:-left-1",
];

function Tooltip({
  onOpenChange,
  onOpenChangeComplete,
  onPayloadChange,
  ...props
}: ComponentProps<typeof TooltipPrimitive>) {
  const { keyed, handlers } = useKeyedPopup({
    onOpenChange,
    onOpenChangeComplete,
    onPayloadChange,
  });
  return (
    <KeyedPopup value={keyed}>
      <TooltipPrimitive {...props} {...handlers} />
    </KeyedPopup>
  );
}

function TooltipTrigger(props: ComponentProps<typeof TooltipTriggerPrimitive>) {
  return <TooltipTriggerPrimitive {...props} />;
}

/** `children` may read the payload of the trigger that opened a shared tooltip. */
function TooltipContent<Payload = unknown>({
  className,
  motion = "wgi",
  sideOffset = 8,
  collisionPadding = 8,
  children,
  ...props
}: Omit<ComponentProps<typeof TooltipContentPrimitive<Payload>>, "children"> &
  VariantProps<typeof tooltipVariants> & {
    children?: ReactNode | ((state: TooltipContentState<Payload>) => ReactNode);
  }) {
  const instant = useInstant();
  return (
    <TooltipContentPrimitive<Payload>
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(tooltipVariants({ motion }), className)}
      {...instant}
      {...props}
    >
      {(state) => (
        <>
          {typeof children === "function" ? children(state) : children}
          <TooltipArrowPrimitive className={cn(arrowVariants)} />
        </>
      )}
    </TooltipContentPrimitive>
  );
}

export { Tooltip, TooltipContent, TooltipTrigger };
