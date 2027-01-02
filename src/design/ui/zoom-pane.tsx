"use client";

import { createChange, createViewport, css, definePrimitive, live } from "@ui-sdk/core";
import type { ChangeDetails, Viewport, ViewportReason } from "@ui-sdk/core";
import { createParts } from "@ui-sdk/react/primitive";

/* Zoomable/pannable picture viewer built on @ui-sdk/core createViewport. */

const FITTED = 1;
const CLOSEST = 6;
const READING = 2.6;
const STEP = 1.5;
const STRIDE = 60;
const DOUBLE_MS = 300;
const DOUBLE_PX = 24;

const ARROWS = new Map<string, readonly [number, number]>([
  ["ArrowLeft", [STRIDE, 0]],
  ["ArrowRight", [-STRIDE, 0]],
  ["ArrowUp", [0, STRIDE]],
  ["ArrowDown", [0, -STRIDE]],
]);

interface ZoomViewOptions {
  readonly onPercentChange?: (percent: number, details: ChangeDetails<ViewportReason>) => void;
}

interface ZoomViewState {
  readonly viewport: Viewport;
  readonly percent: number;
  readonly gliding: boolean;
}

const percentOf = (zoom: number) => Math.round(zoom * 100);

function within({ x, y, zoom }: Viewport, frame: HTMLElement | undefined): Viewport {
  const hold = (at: number, size = 0) => Math.min(0, Math.max(size * (1 - zoom), at));
  return { x: hold(x, frame?.clientWidth), y: hold(y, frame?.clientHeight), zoom };
}

const zoomView = definePrimitive({
  name: "zoom-view",
  options: { onPercentChange: "callback" },
  state: (_options: ZoomViewOptions): ZoomViewState => ({
    viewport: { x: 0, y: 0, zoom: FITTED },
    percent: percentOf(FITTED),
    gliding: false,
  }),
  live: ["viewport", "gliding"],
  api: (context) => {
    const change = createChange(context);
    let gliding = false;
    let pressed: { readonly at: number; readonly x: number; readonly y: number } | null = null;
    const viewport = createViewport<ZoomViewState>(context, {
      key: "viewport",
      surface: () => context.element("frame"),
      minZoom: () => FITTED,
      maxZoom: () => CLOSEST,
      message: (zoom) => `${String(percentOf(zoom))}%`,
      set(value, details) {
        context.store.set({ viewport: within(value, context.element("frame")), gliding });
        const percent = percentOf(value.zoom);
        if (percent !== context.store.get().percent) change("percent", percent, details);
        return true;
      },
    });
    const glide = (move: () => boolean) => {
      gliding = true;
      move();
      gliding = false;
    };
    return {
      viewport,
      glide,
      settle: () => {
        context.store.set({ gliding: false });
      },
      hold: () => {
        viewport.setViewport(viewport.get());
      },
      press({ clientX: x, clientY: y, timeStamp: at }: MouseEvent) {
        const again =
          pressed !== null &&
          at - pressed.at < DOUBLE_MS &&
          Math.hypot(x - pressed.x, y - pressed.y) < DOUBLE_PX;
        pressed = again ? null : { at, x, y };
        if (again) {
          glide(() => viewport.zoomTo(viewport.get().zoom > FITTED ? FITTED : READING, { x, y }));
        }
      },
      wheel(event: WheelEvent) {
        if (event.ctrlKey || event.metaKey) {
          viewport.wheel(event);
          return;
        }
        event.preventDefault();
        const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        viewport.zoomBy(
          Math.exp(-event.deltaY * lines * 0.002),
          { x: event.clientX, y: event.clientY },
          { reason: "wheel", event },
        );
      },
      keydown(event: KeyboardEvent) {
        if (viewport.keydown(event)) return;
        const pan = ARROWS.get(event.key);
        if (pan === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        viewport.panBy(pan[0], pan[1], { reason: "imperative", event });
      },
    };
  },
  slots: (slot) => ({
    root: slot({}),
    frame: slot({
      attrs: () => ({
        tabindex: "0",
        role: "group",
        style: css({ position: "absolute", inset: "0", overflow: "clip", "touch-action": "none" }),
      }),
      on: {
        wheel: (event, { api }) => {
          api.wheel(event);
        },
        pointerdown: (event, { api }) => {
          api.viewport.pointerdown(event);
        },
        click: (event, { api }) => {
          api.press(event);
        },
        keydown: (event, { api }) => {
          api.keydown(event);
        },
      },
      bind: (el, { api }) => {
        const watch = new ResizeObserver(api.hold);
        watch.observe(el);
        return () => {
          watch.disconnect();
        };
      },
    }),
    picture: slot({
      attrs: () => ({ style: css({ position: "absolute", inset: "0" }) }),
      live: live((state, { api }) => ({
        style: api.viewport.style(state),
        "data-gliding": state.gliding ? "" : undefined,
      })),
      on: {
        transitionend: (event, { el, api }) => {
          if (event.target === el) api.settle();
        },
      },
    }),
    zoomIn: slot({
      attrs: () => ({ type: "button" }),
      on: {
        click: (_event, { api }) => {
          api.glide(() => api.viewport.zoomBy(STEP));
        },
      },
    }),
    zoomOut: slot({
      attrs: () => ({ type: "button" }),
      on: {
        click: (_event, { api }) => {
          api.glide(() => api.viewport.zoomBy(1 / STEP));
        },
      },
    }),
    reset: slot<object, { percent: number }>({
      state: ({ percent }) => ({ percent }),
      attrs: () => ({ type: "button" }),
      on: {
        click: (_event, { api }) => {
          api.glide(() => api.viewport.zoomTo(FITTED));
        },
      },
    }),
  }),
});

export const {
  Root: ZoomPane,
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
