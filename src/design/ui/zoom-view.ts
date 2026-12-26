import { createChange, createViewport, css, definePrimitive, live } from "@ui-sdk/core";
import type { ChangeDetails, Viewport, ViewportReason } from "@ui-sdk/core";

/* The behavior of a picture people look into (zoom-pane.tsx), built on the
   ui-sdk's createViewport. At 100% the picture fits its frame; from there it
   only grows, and its edges never come inside the frame's. */

const FITTED = 1;
const CLOSEST = 6;
/** Card text at reading size: where a double press goes from the whole picture. */
const READING = 2.6;
const STEP = 1.5;
/** How far an arrow key looks along, in screen pixels. */
const STRIDE = 60;
/** Two presses this close, in time and place, are a double press. */
const DOUBLE_MS = 300;
const DOUBLE_PX = 24;

const ARROWS = new Map<string, readonly [x: number, y: number]>([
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
  /** The zoom as people read it, a whole percent. */
  readonly percent: number;
  /** A button or a double press moved it, so it glides there. A gesture never does. */
  readonly gliding: boolean;
}

function percentOf(zoom: number): number {
  return Math.round(zoom * 100);
}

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
      zoomIn: () => {
        glide(() => viewport.zoomBy(STEP));
      },
      zoomOut: () => {
        glide(() => viewport.zoomBy(1 / STEP));
      },
      reset: () => {
        glide(() => viewport.zoomTo(FITTED));
      },
      settle: () => {
        context.store.set({ gliding: false });
      },
      /** Keeps the edges at the frame's when the frame changes size. */
      hold: () => {
        viewport.setViewport(viewport.get());
      },
      /** A double press goes to reading size at that spot, and back. Two clicks are
          counted by hand: a phone doesn't report a double tap where it can't zoom. */
      press({ clientX: x, clientY: y, timeStamp: at }: MouseEvent) {
        const again =
          pressed !== null &&
          at - pressed.at < DOUBLE_MS &&
          Math.hypot(x - pressed.x, y - pressed.y) < DOUBLE_PX;
        pressed = again ? null : { at, x, y };
        if (!again) return;
        glide(() => viewport.zoomTo(viewport.get().zoom > FITTED ? FITTED : READING, { x, y }));
      },
      /** The wheel zooms at the pointer, as the hint says. With Control or Command, or
          a trackpad pinch, the ui-sdk does. */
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
          api.zoomIn();
        },
      },
    }),
    zoomOut: slot({
      attrs: () => ({ type: "button" }),
      on: {
        click: (_event, { api }) => {
          api.zoomOut();
        },
      },
    }),
    reset: slot<object, { percent: number }>({
      state: ({ percent }) => ({ percent }),
      attrs: () => ({ type: "button" }),
      on: {
        click: (_event, { api }) => {
          api.reset();
        },
      },
    }),
  }),
});

export { zoomView };
