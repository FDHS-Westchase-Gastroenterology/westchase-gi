"use client";

import {
  CarouselContent,
  CarouselItem,
  CarouselNext as CarouselNextPrimitive,
  CarouselPrevious as CarouselPreviousPrimitive,
  Carousel,
  CarouselViewport,
} from "@ui-sdk/react/carousel";

import { classed } from "./classed";

/*
 * The ui-sdk Carousel: slides on a rail that scrolls and snaps natively, so
 * touch works before any script does. Slides mostly out of view are inert;
 * Previous and Next stay focusable, dimmed, at the ends.
 *
 * The slides' size, gap and inset belong to the consumer's stylesheet. The
 * patient testimonials (`.rail`, globals.css) are the first.
 */

/* A hairline ring that inks navy under the pointer; at its end it fades. */
const step = [
  "rounded-full border-[1.5px] border-line-2 p-2.5 transition-colors",
  "hover:not-data-disabled:border-navy hover:not-data-disabled:bg-white",
  "data-disabled:cursor-default data-disabled:opacity-45",
];

const CarouselPrevious = classed(CarouselPreviousPrimitive, step);

const CarouselNext = classed(CarouselNextPrimitive, step);

export {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  CarouselViewport,
};
