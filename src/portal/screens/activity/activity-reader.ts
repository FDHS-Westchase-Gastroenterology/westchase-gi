import { useEffect, useRef, useState } from "react";

import { readActivityPage } from "@/domains/activity/actions";
import { activityHref } from "@/domains/activity/contract/activity-contracts";
import type {
  ActivityCursor,
  ActivityFailureCode,
  ActivityPage,
  ActivityRow,
  ActivityUrlFilters,
} from "@/domains/activity/contract/activity-contracts";

/* The Activity log's reader (issue #357): the state behind the screen. It owns the filters, the
   search and the reads, and tells the parts how the list stands by name. */

const SEARCH_SETTLE_MS = 250;

type Status =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "more" }
  | { readonly kind: "failed"; readonly code: ActivityFailureCode; readonly more: boolean };

const UNAVAILABLE = { ok: false, code: "unavailable" } as const satisfies ActivityPage;

/** Whether these filters leave anything out; the search is not one of them. */
export function hasFilters(filters: ActivityUrlFilters): boolean {
  return activityHref(filters) !== "/admin/audit";
}

/** The address bar follows the filters without a navigation; the Technical record's page stays. */
function writeAddress(filters: ActivityUrlFilters) {
  const current = new URL(window.location.href);
  const next = new URL(activityHref(filters), current.origin);
  const page = current.searchParams.get("page");
  if (page !== null) next.searchParams.set("page", page);
  const search = next.searchParams.toString().replaceAll("%2C", ",");
  window.history.replaceState(
    window.history.state,
    "",
    `${next.pathname}${search === "" ? "" : `?${search}`}${current.hash}`,
  );
}

/** The list's reads: the filters and search it was asked for, the rows it holds, and how to read on. */
export function useActivityReader(initialFilters: ActivityUrlFilters, initialPage: ActivityPage) {
  const [filters, setFilters] = useState<ActivityUrlFilters>(initialFilters);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<readonly ActivityRow[]>(initialPage.ok ? initialPage.rows : []);
  const [cursor, setCursor] = useState<ActivityCursor>(
    initialPage.ok ? initialPage.nextCursor : null,
  );
  const [hidden, setHidden] = useState(initialPage.ok ? (initialPage.counts?.hidden ?? 0) : 0);
  const [status, setStatus] = useState<Status>(
    initialPage.ok ? { kind: "idle" } : { kind: "failed", code: initialPage.code, more: false },
  );
  // What the list on screen was read with: the empty states speak to it.
  const [shown, setShown] = useState({ filters: initialFilters, query: "" });

  const sequence = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** The next rows for these filters and words, reading on past pages where nothing matched; null
      when a later read has begun meanwhile. */
  async function read(
    forFilters: ActivityUrlFilters,
    words: string,
    from: ActivityCursor,
  ): Promise<ActivityPage | null> {
    sequence.current += 1;
    const mine = sequence.current;
    let page: ActivityPage;
    let place = from;
    do {
      // Each page says where the next one starts.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      page = await readActivityPage(
        { ...forFilters, query: words === "" ? undefined : words },
        place,
      ).catch(() => UNAVAILABLE);
      if (mine !== sequence.current) return null;
      place = page.ok && page.rows.length === 0 ? page.nextCursor : null;
    } while (place !== null);
    return page;
  }

  /** Read the first page for these filters and search; a later read wins over an earlier one. */
  async function reload(nextFilters: ActivityUrlFilters, nextQuery: string) {
    setStatus({ kind: "loading" });
    const words = nextQuery.trim();
    const page = await read(nextFilters, words, null);
    if (page === null) return;
    setShown({ filters: nextFilters, query: words });
    if (!page.ok) {
      setRows([]);
      setCursor(null);
      setHidden(0);
      setStatus({ kind: "failed", code: page.code, more: false });
      return;
    }
    setRows(page.rows);
    setCursor(page.nextCursor);
    setHidden(page.counts?.hidden ?? 0);
    setStatus({ kind: "idle" });
  }

  async function readMore() {
    if (cursor === null) return;
    setStatus({ kind: "more" });
    const page = await read(filters, query.trim(), cursor);
    if (page === null) return;
    if (!page.ok) {
      setStatus({ kind: "failed", code: page.code, more: true });
      return;
    }
    setRows((current) => [...current, ...page.rows]);
    setCursor(page.nextCursor);
    setStatus({ kind: "idle" });
  }

  function applyFilters(next: ActivityUrlFilters) {
    if (settle.current !== null) clearTimeout(settle.current);
    setFilters(next);
    writeAddress(next);
    void reload(next, query);
  }

  function clearAll() {
    if (settle.current !== null) clearTimeout(settle.current);
    setQuery("");
    setFilters({});
    writeAddress({});
    void reload({}, "");
  }

  function search(text: string) {
    setQuery(text);
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      void reload(filters, text);
    }, SEARCH_SETTLE_MS);
  }

  function retry() {
    void reload(filters, query);
  }

  useEffect(
    () => () => {
      if (settle.current !== null) clearTimeout(settle.current);
    },
    [],
  );

  return {
    filters,
    query,
    rows,
    cursor,
    hidden,
    shown,
    idle: status.kind === "idle",
    loading: status.kind === "loading",
    loadingMore: status.kind === "more",
    /** Why the list itself could not be read; null when it could. */
    failed: status.kind === "failed" && !status.more ? status.code : null,
    /** The rows shown stand, but the next page could not be read. */
    moreFailed: status.kind === "failed" && status.more,
    /** Whether the controls narrow the log now, whatever the list on screen was read with. */
    filtered: hasFilters(filters) || query.trim() !== "",
    readMore,
    applyFilters,
    clearAll,
    search,
    retry,
  };
}

export type ActivityReader = ReturnType<typeof useActivityReader>;
