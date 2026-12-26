import { createChange, createRovingFocus, definePrimitive, elements } from "@ui-sdk/core";
import type { ChangeDetails } from "@ui-sdk/core";

/* The behavior of a table body whose rows hold one active row
   (table-roving.tsx), built on the ui-sdk's createRovingFocus. */

interface RovingRowsOptions {
  readonly activeRow: string | null;
  readonly onActiveRowChange?: (
    id: string,
    details: ChangeDetails<"list-navigation" | "item-press">,
  ) => void;
}

interface RovingRowsState {
  readonly activeRow: string | null;
  /** The control holding the body's tab stop. */
  readonly focused: string | null;
}

const rovingRows = definePrimitive({
  name: "roving-rows",
  options: { activeRow: "value", onActiveRowChange: "callback" },
  controlled: ["activeRow"],
  state: ({ activeRow }: RovingRowsOptions): RovingRowsState => ({ activeRow, focused: activeRow }),
  sync: ({ activeRow }) => ({ activeRow, focused: activeRow }),
  api: (context) => {
    const change = createChange(context);
    let shown = context.store.get().activeRow;
    /* Keys pressed outside the body move the active row too, so it comes
       into view whichever way it moved. */
    context.onDestroy(
      context.store.subscribe(() => {
        const { activeRow } = context.store.get();
        if (activeRow === shown) return;
        shown = activeRow;
        const row = elements(context, "row").find(({ key }) => key === activeRow);
        row?.el.scrollIntoView({ block: "nearest" });
      }),
    );
    return {
      activate(id: string, reason: "list-navigation" | "item-press", event?: Event) {
        if (id !== context.store.get().activeRow) change("activeRow", id, { reason, event });
      },
      roving: createRovingFocus<RovingRowsState, { leaving?: boolean }>(context, {
        slot: "control",
        key: "focused",
        focusable: (item) => item.props.leaving !== true,
      }),
    };
  },
  slots: (slot) => ({
    root: slot({}),
    row: slot<{ value: string; leaving?: boolean }>({
      props: { value: "string", leaving: "boolean" },
      attrs: (state, { key, props }) => ({
        "data-highlighted": state.activeRow === key && props.leaving !== true ? "" : undefined,
      }),
      on: {
        focusin: (_event, { api, key }) => {
          api.activate(key, "list-navigation");
        },
        pointerdown: (event, { api, key }) => {
          api.activate(key, "item-press", event);
        },
      },
    }),
    control: slot<{ value?: string; leaving?: boolean }>({
      props: {
        value: { kind: "string", from: "row" },
        leaving: { kind: "boolean", from: "row" },
      },
      attrs: (state, part) => ({ tabindex: part.api.roving.tabIndex(state, part) }),
      on: {
        keydown: (event, { api, el }) => {
          if (el !== undefined && !event.shiftKey) api.roving.keydown(event, el);
        },
      },
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
});

export { rovingRows };
