"use client";

import {
  Collapsible,
  CollapsiblePanel as CollapsiblePanelPrimitive,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";

import { classed } from "./classed";

/** Shared height-reveal motion for `CollapsiblePanel` and `AccordionPanel`. */
export const DISCLOSURE_PANEL_MOTION = [
  "overflow-hidden transition-[height]",
  "duration-(--motion-base-duration) ease-(--motion-standard)",
  "data-starting-style:h-0 data-ending-style:h-0",
  "data-ending-style:duration-(--motion-fast-duration)",
];

const CollapsiblePanel = classed(CollapsiblePanelPrimitive, [
  "h-(--collapsible-panel-height)",
  ...DISCLOSURE_PANEL_MOTION,
]);

export { Collapsible, CollapsiblePanel, CollapsibleTrigger };
