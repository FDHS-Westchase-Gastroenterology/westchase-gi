"use client";

import {
  Accordion as AccordionPrimitive,
  AccordionHeader,
  AccordionItem as AccordionItemPrimitive,
  AccordionPanel as AccordionPanelPrimitive,
  AccordionTrigger,
} from "@ui-sdk/react/accordion";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Accordion: a list of headed rows that open in place, such as
 * Help's topics. The parts carry no paint, because the consumer's row is the
 * trigger; its chevron reads `data-open`. `hiddenUntilFound` keeps closed
 * answers findable with the browser's find in page.
 *
 * The panel moves the way a Collapsible's does (ui/collapsible.tsx).
 */
const accordionPanelVariants = cva(["overflow-hidden"], {
  variants: {
    motion: {
      wgi: [
        "h-(--accordion-panel-height) transition-[height]",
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

function Accordion<Value extends string = string>(
  props: ComponentProps<typeof AccordionPrimitive<Value>>,
) {
  return <AccordionPrimitive<Value> {...props} />;
}

function AccordionItem(props: ComponentProps<typeof AccordionItemPrimitive>) {
  return <AccordionItemPrimitive {...props} />;
}

function AccordionPanel({
  className,
  motion = "wgi",
  ...props
}: ComponentProps<typeof AccordionPanelPrimitive> & VariantProps<typeof accordionPanelVariants>) {
  return (
    <AccordionPanelPrimitive
      className={cn(accordionPanelVariants({ motion }), className)}
      {...props}
    />
  );
}

export { Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger };
