"use client";

import {
  Tooltip as TooltipPrimitive,
  TooltipArrow as TooltipArrowPrimitive,
  TooltipContent as TooltipContentPrimitive,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip";
import type { TooltipContentState } from "@ui-sdk/react/tooltip";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

import { POPUP_MOTION, keyedRoot, useInstant } from "./keyed-popup";

/* Navy-900 label tooltip with arrow and popover-temperament motion. */

const tooltipClasses = [
  "w-fit max-w-xs overflow-visible rounded-[6px] px-2.5 py-1.5",
  "bg-navy-900 font-sans text-[0.8125rem] leading-[1.125rem] font-normal text-white",
  "shadow-[0_4px_10px_rgb(16_20_58/0.18)]",
  ...POPUP_MOTION,
];

const arrowClasses = cn(
  "size-2 rotate-45 rounded-[1px] bg-navy-900",
  "data-[side=top]:-bottom-1 data-[side=bottom]:-top-1",
  "data-[side=left]:-right-1 data-[side=right]:-left-1",
);

const Tooltip = keyedRoot(TooltipPrimitive);

function TooltipContent<Payload = unknown>({
  className,
  sideOffset = 8,
  collisionPadding = 8,
  children,
  ...props
}: Omit<ComponentProps<typeof TooltipContentPrimitive<Payload>>, "children"> & {
  children?: ReactNode | ((state: TooltipContentState<Payload>) => ReactNode);
}) {
  return (
    <TooltipContentPrimitive<Payload>
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(tooltipClasses, className)}
      {...useInstant()}
      {...props}
    >
      {(state) => (
        <>
          {typeof children === "function" ? children(state) : children}
          <TooltipArrowPrimitive className={arrowClasses} />
        </>
      )}
    </TooltipContentPrimitive>
  );
}

export { Tooltip, TooltipContent, TooltipTrigger };
