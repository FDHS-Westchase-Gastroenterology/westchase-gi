"use client";

import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel as AccordionPanelPrimitive,
  AccordionTrigger,
} from "@ui-sdk/react/accordion";

import { classed } from "./classed";
import { DISCLOSURE_PANEL_MOTION } from "./collapsible";

const AccordionPanel = classed(AccordionPanelPrimitive, [
  "h-(--accordion-panel-height)",
  ...DISCLOSURE_PANEL_MOTION,
]);

export { Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger };
