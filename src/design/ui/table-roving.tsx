"use client";

import { createChange, createRovingFocus, definePrimitive, elements } from "@ui-sdk/core";
import type { ChangeDetails } from "@ui-sdk/core";
import { createParts } from "@ui-sdk/react/primitive";
import type { ComponentProps } from "react";

import { TableBody, TableRow } from "./table";

/* Roving-tabindex rows for ui/table (client half; ui/table stays server-safe). */

interface RovingRowsOptions {
  readonly activeRow: string | null;
  readonly onActiveRowChange?: (
    id: string,
    details: ChangeDetails<"list-navigation" | "item-press">,
  ) => void;
}

interface RovingRowsState {
  readonly activeRow: string | null;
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
    context.onDestroy(
      context.store.subscribe(() => {
        const { activeRow } = context.store.get();
        if (activeRow === shown) return;
        shown = activeRow;
        elements(context, "row")
          .find(({ key }) => key === activeRow)
          ?.el.scrollIntoView({ block: "nearest" });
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

const {
  Root: Body,
  Row,
  Control: TableRovingControl,
} = createParts(rovingRows, { root: "tbody", row: "tr", control: "button" });

function TableRovingBody(props: ComponentProps<typeof Body>) {
  return <Body render={<TableBody />} {...props} />;
}

function TableRovingRow(props: ComponentProps<typeof Row>) {
  return <Row render={<TableRow />} inert={props.leaving} {...props} />;
}

export { TableRovingBody, TableRovingControl, TableRovingRow };
