import { cn } from "cn";
import type { ComponentProps } from "react";

import { classedTag } from "./classed";

/* A table in the portal's audit recipe: line-bordered rows, uppercase
 * muted headers, px-5 rhythm. Server-safe on purpose (plain elements, no
 * client hooks). Consumers own their scroll wrappers (a focusable region
 * with an aria label scrolls better than a bare div), and one toggles
 * `hidden md:table` on the element itself. `TableHead` defaults
 * to `scope="col"` because every header in both products labels a
 * column; a row header passes `scope="row"`. */

const Table = classedTag("table", "table", "w-full caption-bottom text-left text-[0.9rem]");

const TableHeader = classedTag(
  "thead",
  "table-header",
  "text-[0.8rem] tracking-[0.06em] text-muted-ink uppercase [&_tr]:border-b",
);

const TableBody = classedTag("tbody", "table-body", "[&_tr:last-child]:border-0");

const TableRow = classedTag("tr", "table-row", "border-b border-line");

function TableHead({ className, scope = "col", ...props }: ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      scope={scope}
      className={cn("px-5 py-3.5 align-middle font-bold whitespace-nowrap", className)}
      {...props}
    />
  );
}

const TableCell = classedTag("td", "table-cell", "px-5 py-3 align-middle");

export { Table, TableHeader, TableBody, TableHead, TableRow, TableCell };
