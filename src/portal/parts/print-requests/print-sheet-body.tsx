"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";

import { fast } from "@/design/motion";
import { Button } from "@/design/ui/button";
import { buttonVariants } from "@/design/ui/button-variants";
import { Checkbox, CheckboxGroup } from "@/design/ui/checkbox";
import { DialogClose } from "@/design/ui/dialog";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/design/ui/table";
import { TableRovingBody, TableRovingControl, TableRovingRow } from "@/design/ui/table-roving";
import { readActiveFilters, withParam } from "@/domains/requests/contract/filters";
import type { ActiveFilter, FilterKey } from "@/domains/requests/contract/filters";
import { applyFilters, closedTailCut, requestCount } from "@/domains/requests/contract/home-line";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { PRINT_ID_LIMIT, printPacketIdsHref } from "@/domains/requests/contract/print-selection";
import { LineStatusBadge } from "@/portal/parts/request-filters/badge";
import { FilterBar } from "@/portal/parts/request-filters/filter-bar";
import {
  ClosedTailNote,
  FilterEmptyState,
} from "@/portal/parts/request-filters/filter-empty-state";
import { useFilterEditing } from "@/portal/parts/request-filters/use-filter-editing";

import { PrintPreview, usePreviewRead } from "./print-preview";

import "./print-requests.css";
import "@/portal/parts/request-filters/request-filters.css";

/* What the Print sheet holds: its own filters over Home's lines, the table
   of what will print, the highlighted row's page, and the footer that
   prints it (issue #332, P1–P4). */

type Line = Readonly<HomeLine>;

const LEAVE_MS = fast.duration * 1000;
const isPrintable = (chosen: number) => chosen > 0 && chosen <= PRINT_ID_LIMIT;
const oldestFirst = (a: Line, b: Line) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id);
const chosenBefore = (chosen: readonly Line[], line: Line) =>
  chosen.filter((other) => oldestFirst(other, line) < 0).length;

function useShownRows(rows: readonly Line[]) {
  const [shown, setShown] = useState<{
    readonly rows: readonly Line[];
    readonly arriving: ReadonlySet<string>;
    readonly leaving: readonly Line[];
  }>({ rows, arriving: new Set(), leaving: [] });
  if (shown.rows !== rows) {
    const next = new Set(rows.map((line) => line.id));
    const before = new Set(shown.rows.map((line) => line.id));
    const gone = new Map<string, Line>();
    for (const line of [...shown.leaving, ...shown.rows]) {
      if (!next.has(line.id)) gone.set(line.id, line);
    }
    setShown({
      rows,
      arriving: new Set(rows.filter((line) => !before.has(line.id)).map((line) => line.id)),
      leaving: [...gone.values()],
    });
  }
  const hasLeavers = shown.leaving.length > 0;
  useEffect(() => {
    if (!hasLeavers) return undefined;
    const timer = setTimeout(() => {
      setShown((current) => ({ ...current, leaving: [] }));
    }, LEAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [hasLeavers, shown.rows]);

  const display = useMemo(
    () => [...shown.rows, ...shown.leaving].toSorted(oldestFirst),
    [shown.rows, shown.leaving],
  );
  const leaving = useMemo(() => new Set(shown.leaving.map((line) => line.id)), [shown.leaving]);
  return { display, arriving: shown.arriving, leaving };
}

/* Keys belong to the sheet everywhere but where they already mean
   something: the filter bar and its popovers, and anything typed into. */
const OWN_KEYS = '.wgi-filter-bar, [data-slot="popover-content"], input, textarea, select';

/** The sheet when Home's queue could not be read: nothing to filter or print. */
export function PrintSheetUnavailable() {
  return (
    <>
      <div className="wgi-glass-well wgi-print-unavailable" data-testid="print-unavailable">
        <div className="wgi-empty">
          <h2>Today&rsquo;s calls could not load.</h2>
          <p>This is not an empty day. Reload Home, then print from the live line.</p>
          <Link href="/admin" className="wgi-empty-clear">
            Reload Home
          </Link>
        </div>
      </div>
      <PrintSheetFooter total={0} chosen={[]} printRef={null} />
    </>
  );
}

export function PrintSheetBody({
  lines,
  nowMs,
  closedCapped,
  search,
  printedAt,
  printedBy,
}: Readonly<{
  lines: readonly Line[];
  nowMs: number;
  closedCapped: boolean;
  /** Home's search string at the moment the sheet opened. */
  search: string;
  printedAt: string;
  printedBy: string | null;
}>) {
  /* The sheet's own filters, seeded from Home's URL as it was on open. */
  const [active, setActive] = useState<readonly ActiveFilter[]>(() => readActiveFilters(search));
  const { suggestions, setParam, activate, remove, clearFilters } = useFilterEditing(lines, nowMs, {
    active,
    writeParam: (key: FilterKey, raw: string | null) => {
      setActive((current) => withParam(current, key, raw));
    },
    clearAll: () => {
      setActive([]);
    },
  });

  const rows = useMemo(() => applyFilters(lines, active).toSorted(oldestFirst), [lines, active]);
  const { display, arriving, leaving } = useShownRows(rows);

  /* Left out by id, so a row a filter brings in arrives chosen. */
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const chosen = rows.filter((line) => !excluded.has(line.id));
  const pageOf = new Map(chosen.map((line, index) => [line.id, index + 1]));

  /* The highlight stays on its row while the row is listed, and falls to
     the first row when a filter takes it away. */
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlighted = rows.find((line) => line.id === highlightId) ?? rows.at(0) ?? null;
  const highlightedLeftOut = highlighted !== null && excluded.has(highlighted.id);

  /* A left-out row previews as the page it would take if put back. */
  const previewPage =
    highlighted === null
      ? 1
      : (pageOf.get(highlighted.id) ?? chosenBefore(chosen, highlighted) + 1);

  const { read, retry } = usePreviewRead(highlighted);

  const printRef = useRef<HTMLAnchorElement>(null);

  const toggle = (id: string) => {
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /* The table's boxes, taken together: the head's box checks or clears them all. */
  const include = (included: readonly string[]) => {
    const kept = new Set(included);
    setExcluded((current) => {
      const next = new Set(current);
      for (const { id } of rows) {
        if (kept.has(id)) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  /* The table's rows walk themselves (ui/table-roving); from anywhere else
     in the sheet the arrows still move the highlight, and the table
     scrolls it into view. */
  const move = (delta: number) => {
    if (highlighted === null) return;
    const at = rows.findIndex((line) => line.id === highlighted.id);
    const target = rows.at(Math.min(rows.length - 1, Math.max(0, at + delta)));
    if (target !== undefined) setHighlightId(target.id);
  };

  const printable = isPrintable(chosen.length);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(OWN_KEYS) !== null) return;
    const control = target.closest("button, a") !== null;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        move(event.key === "ArrowDown" ? 1 : -1);
        break;
      case " ":
        /* A focused box toggles itself, and it is the highlighted row's. */
        if (control || highlighted === null) return;
        event.preventDefault();
        toggle(highlighted.id);
        break;
      case "Enter":
        if (control || !printable) return;
        event.preventDefault();
        printRef.current?.click();
        break;
      default:
    }
  };

  return (
    <div className="flex min-h-0 flex-auto flex-col" onKeyDown={onKeyDown}>
      <FilterBar
        active={active}
        suggestions={suggestions}
        nowMs={nowMs}
        setParam={setParam}
        onRemove={remove}
        onActivate={activate}
      />

      <div className="wgi-glass-well wgi-print-well">
        <div className="flex min-h-0 flex-col px-4 pt-3 pb-3.5">
          {/* The column heads stay when nothing matches (P4): the table is
              still what will print, and the empty state says why it is empty. */}
          <CheckboxGroup
            aria-label="Requests to print"
            className="wgi-print-scroll"
            allValues={rows.map(({ id }) => id)}
            value={chosen.map(({ id }) => id)}
            onValueChange={include}
          >
            <Table className="wgi-print-table" data-testid="print-table">
              <TableHeader className="tracking-normal normal-case">
                <TableRow>
                  <TableHead className="wgi-print-check">
                    <Checkbox
                      parent
                      aria-label="Include every request"
                      data-testid="print-select-all"
                      disabled={rows.length === 0}
                    />
                  </TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Received</TableHead>
                  <TableHead className="wgi-print-page">Page</TableHead>
                </TableRow>
              </TableHeader>
              <TableRovingBody
                activeRow={highlighted?.id ?? null}
                onActiveRowChange={setHighlightId}
              >
                {display.map((line) => {
                  const gone = leaving.has(line.id);
                  const page = gone ? null : (pageOf.get(line.id) ?? null);
                  return (
                    <TableRovingRow
                      key={line.id}
                      value={line.id}
                      leaving={gone}
                      data-row-id={line.id}
                      data-left-out={(!gone && page === null) || undefined}
                      data-arriving={arriving.has(line.id) || undefined}
                      data-leaving={gone || undefined}
                      className="wgi-print-row"
                    >
                      <TableCell className="wgi-print-check">
                        <TableRovingControl
                          render={<Checkbox value={line.id} aria-label={`Include ${line.name}`} />}
                        />
                      </TableCell>
                      <TableCell className="wgi-print-name" data-ui-redact="patient-name">
                        {line.name}
                      </TableCell>
                      <TableCell>
                        <LineStatusBadge status={line.status} />
                      </TableCell>
                      <TableCell
                        className="whitespace-nowrap text-slate-800"
                        title={line.receivedFull}
                      >
                        {line.receivedRel}
                      </TableCell>
                      <TableCell className="wgi-print-page">{page ?? "—"}</TableCell>
                    </TableRovingRow>
                  );
                })}
              </TableRovingBody>
            </Table>
            {rows.length === 0 ? (
              <FilterEmptyState
                lines={lines}
                active={active}
                nowMs={nowMs}
                testIdPrefix="print"
                onShowAll={() => {
                  setParam("status", null);
                }}
                onClear={clearFilters}
              />
            ) : null}
            {closedTailCut(active, closedCapped) ? <ClosedTailNote /> : null}
          </CheckboxGroup>
          {rows.length === 0 ? null : (
            <p className="mt-2 mb-0 flex flex-none items-center gap-1.5 text-[0.8125rem] text-wgi-muted">
              <KbdGroup aria-hidden="true">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
              </KbdGroup>
              <span className="sr-only">Up and down arrows:</span> to preview · <Kbd>Space</Kbd> to
              include or leave out
            </p>
          )}
        </div>
        <PrintPreview
          line={highlighted}
          read={read}
          page={previewPage}
          total={highlightedLeftOut ? chosen.length + 1 : chosen.length}
          leftOut={highlightedLeftOut}
          printedAt={printedAt}
          printedBy={printedBy}
          onRetry={retry}
        />
      </div>

      <PrintSheetFooter total={rows.length} chosen={chosen} printRef={printRef} />
    </div>
  );
}

function printSummary(total: number, chosen: number): string {
  if (total === 0) return "No requests";
  if (chosen > PRINT_ID_LIMIT) {
    return `${chosen} chosen · Print up to ${PRINT_ID_LIMIT} at a time`;
  }
  if (chosen === 0) return `None of ${requestCount(total)} chosen`;
  const pages = chosen === 1 ? "1 page" : `${chosen} pages`;
  const head = chosen === total ? requestCount(total) : `${chosen} of ${requestCount(total)}`;
  return `${head} · ${pages} · oldest first`;
}

function PrintSheetFooter({
  total,
  chosen,
  printRef,
}: Readonly<{
  total: number;
  chosen: readonly Line[];
  printRef: RefObject<HTMLAnchorElement | null> | null;
}>) {
  return (
    <footer className="wgi-glass-footer flex items-center gap-3">
      <p
        className="my-0 ms-3 me-auto text-[0.875rem] text-slate-800 tabular-nums"
        data-testid="print-summary"
      >
        {printSummary(total, chosen.length)}
      </p>
      <DialogClose data-glass="secondary" render={<Button variant="outline" />}>
        Cancel
      </DialogClose>
      {isPrintable(chosen.length) ? (
        /* A plain anchor, never a prefetching Link: the packet route
           records a print audit when it renders. */
        <DialogClose
          data-glass="primary"
          data-testid="print-requests-submit"
          render={
            <a
              ref={printRef}
              href={printPacketIdsHref(
                chosen.map((line) => line.id),
                true,
              )}
              target="_blank"
              rel="noopener"
              className={buttonVariants()}
            >
              Print {requestCount(chosen.length)}
            </a>
          }
        />
      ) : (
        <Button disabled data-glass="primary" data-testid="print-requests-submit">
          Print
        </Button>
      )}
    </footer>
  );
}
