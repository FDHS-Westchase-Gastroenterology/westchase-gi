"use client";

import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel as AccordionPanelPrimitive,
  AccordionTrigger,
} from "@ui-sdk/react/accordion";

import { classed, DISCLOSURE_PANEL_MOTION } from "./classed";

const AccordionPanel = classed(AccordionPanelPrimitive, [
  "h-(--accordion-panel-height)",
  ...DISCLOSURE_PANEL_MOTION,
]);

export { Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger };
