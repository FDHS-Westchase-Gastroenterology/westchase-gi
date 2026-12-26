"use client";

import {
  Collapsible,
  CollapsiblePanel as CollapsiblePanelPrimitive,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Collapsible: a summary that opens in place to show what it holds.
 * The root and trigger carry no paint, because the consumer's row is the
 * trigger; its chevron reads `data-open`.
 *
 * The panel's motion is an axis:
 * - `wgi` (default): its height follows --collapsible-panel-height on the
 *   base beat and closes on the fast one, both on --motion-standard.
 * - `none`: the panel opens and closes at once unless the consumer's class
 *   moves it.
 */
const collapsiblePanelVariants = cva(["overflow-hidden"], {
  variants: {
    motion: {
      wgi: [
        "h-(--collapsible-panel-height) transition-[height]",
        "duration-(--motion-base-duration) ease-(--motion-standard)",
        "data-starting-style:h-0 data-ending-style:h-0",
        "data-ending-style:duration-(--motion-fast-duration)",
      ],
      none: "",
    },
  },
  defaultVariants: {
    motion: "wgi",
  },
});

function CollapsiblePanel({
  className,
  motion = "wgi",
  ...props
}: ComponentProps<typeof CollapsiblePanelPrimitive> &
  VariantProps<typeof collapsiblePanelVariants>) {
  return (
    <CollapsiblePanelPrimitive
      className={cn(collapsiblePanelVariants({ motion }), className)}
      {...props}
    />
  );
}

export { Collapsible, CollapsiblePanel, CollapsibleTrigger };
