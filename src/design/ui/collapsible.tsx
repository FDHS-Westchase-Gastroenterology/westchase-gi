"use client";

import {
  Collapsible,
  CollapsiblePanel as CollapsiblePanelPrimitive,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";

import { classed, DISCLOSURE_PANEL_MOTION } from "./classed";

const CollapsiblePanel = classed(CollapsiblePanelPrimitive, [
  "h-(--collapsible-panel-height)",
  ...DISCLOSURE_PANEL_MOTION,
]);

export { Collapsible, CollapsiblePanel, CollapsibleTrigger };
