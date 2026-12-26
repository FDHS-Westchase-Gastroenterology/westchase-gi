"use client";

import { createParts } from "@ui-sdk/react/primitive";
import type { ComponentProps } from "react";

import { rovingRows } from "./roving-rows";
import { TableBody, TableRow } from "./table";

/*
 * Roving rows for ui/table (issue #360): a body whose rows hold one active
 * row, with that row's control the body's single tab stop. The pattern is
 * the WAI-ARIA roving tabindex of a listbox or grid, kept on a real table
 * so the column heads still label the cells. The Home Print sheet's rows
 * are the first consumer (print-sheet-body.tsx).
 *
 * ArrowUp and ArrowDown move focus and the active row one step, Home and
 * End to the ends, past a row that is `leaving`; a pointer press or a
 * focused control makes its row active. The consumer holds the active id,
 * so keys outside the body may move it too. TableRovingControl is a row's
 * control (a checkbox, a link), given as its `render`.
 *
 * ui/table stays server-safe; this module is the client half. No paint:
 * the active row carries `data-highlighted`, and the consumer draws it.
 */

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
