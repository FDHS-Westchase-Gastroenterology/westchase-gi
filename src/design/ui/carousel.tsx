"use client";

import {
  CarouselContent as CarouselContentPrimitive,
  CarouselItem as CarouselItemPrimitive,
  CarouselNext as CarouselNextPrimitive,
  CarouselPrevious as CarouselPreviousPrimitive,
  Carousel as CarouselPrimitive,
  CarouselViewport as CarouselViewportPrimitive,
} from "@ui-sdk/react/carousel";
import { cn } from "cn";
import type { ComponentProps } from "react";

/*
 * The ui-sdk Carousel: slides on a rail that scrolls and snaps natively, so
 * touch works before any script does. Slides mostly out of view are inert;
 * Previous and Next stay focusable, dimmed, at the ends.
 *
 * The slides' size, gap and inset belong to the consumer's stylesheet. The
 * patient testimonials (`.rail`, globals.css) are the first.
 */

function Carousel(props: ComponentProps<typeof CarouselPrimitive>) {
  return <CarouselPrimitive {...props} />;
}

function CarouselViewport(props: ComponentProps<typeof CarouselViewportPrimitive>) {
  return <CarouselViewportPrimitive {...props} />;
}

function CarouselContent(props: ComponentProps<typeof CarouselContentPrimitive>) {
  return <CarouselContentPrimitive {...props} />;
}

function CarouselItem(props: ComponentProps<typeof CarouselItemPrimitive>) {
  return <CarouselItemPrimitive {...props} />;
}

/* A hairline ring that inks navy under the pointer; at its end it fades. */
const step = [
  "rounded-full border-[1.5px] border-line-2 p-2.5 transition-colors",
  "hover:not-data-disabled:border-navy hover:not-data-disabled:bg-white",
  "data-disabled:cursor-default data-disabled:opacity-45",
];

function CarouselPrevious({
  className,
  ...props
}: ComponentProps<typeof CarouselPreviousPrimitive>) {
  return <CarouselPreviousPrimitive className={cn(step, className)} {...props} />;
}

function CarouselNext({ className, ...props }: ComponentProps<typeof CarouselNextPrimitive>) {
  return <CarouselNextPrimitive className={cn(step, className)} {...props} />;
}

export {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  CarouselViewport,
};
