"use client";

import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel as AccordionPanelPrimitive,
  AccordionTrigger,
} from "@ui-sdk/react/accordion";

import { classed } from "./classed";

/*
 * The ui-sdk Accordion: a list of headed rows that open in place, such as
 * Help's topics. The parts carry no paint, because the consumer's row is the
 * trigger; its chevron reads `data-open`. `hiddenUntilFound` keeps closed
 * answers findable with the browser's find in page.
 *
 * The panel moves the way a Collapsible's does (ui/collapsible.tsx).
 */
const AccordionPanel = classed(AccordionPanelPrimitive, [
  "overflow-hidden",
  "h-(--accordion-panel-height) transition-[height]",
  "duration-(--motion-base-duration) ease-(--motion-standard)",
  "data-starting-style:h-0 data-ending-style:h-0",
  "data-ending-style:duration-(--motion-fast-duration)",
]);

export { Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger };
