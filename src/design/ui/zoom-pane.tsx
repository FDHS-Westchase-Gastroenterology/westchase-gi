"use client";

import { createParts } from "@ui-sdk/react/primitive";
import type { ComponentProps } from "react";

import { zoomView } from "./zoom-view";

/*
 * A picture people look into, with a photo app's gestures: pinch, double
 * press, wheel, drag, and `+`, `-`, `0` and the arrow keys once the frame has
 * focus. zoom-view.ts holds the behavior.
 *
 * ZoomPaneFrame fills the nearest positioned ancestor and needs an
 * `aria-label`; ZoomPanePicture fills the frame at 100% and holds the picture
 * alone. The buttons sit beside the frame, inside ZoomPane. ZoomPaneReset's
 * children may read `{ percent }`. No paint: `data-gliding` on the picture
 * marks a move a button or a double press made, and the consumer's
 * stylesheet gives it its beat (`.pc-picture`, globals.css).
 */

const {
  Root,
  Frame: ZoomPaneFrame,
  Picture: ZoomPanePicture,
  ZoomIn: ZoomPaneIn,
  ZoomOut: ZoomPaneOut,
  Reset: ZoomPaneReset,
} = createParts(zoomView, {
  root: "div",
  frame: "div",
  picture: "div",
  zoomIn: "button",
  zoomOut: "button",
  reset: "button",
});

function ZoomPane(props: ComponentProps<typeof Root>) {
  return <Root {...props} />;
}

export { ZoomPane, ZoomPaneFrame, ZoomPaneIn, ZoomPaneOut, ZoomPanePicture, ZoomPaneReset };
