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

const SEARCH_SETTLE_MS = 250;
const UNAVAILABLE = { ok: false, code: "unavailable" } as const satisfies ActivityPage;

type Status =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "more" }
  | { readonly kind: "failed"; readonly code: ActivityFailureCode; readonly more: boolean };

interface FeedState {
  readonly rows: readonly ActivityRow[];
  readonly cursor: ActivityCursor;
  readonly hidden: number;
  readonly status: Status;
  readonly shown: Readonly<{ filters: ActivityUrlFilters; query: string }>;
}

export const hasFilters = (filters: ActivityUrlFilters) => activityHref(filters) !== "/admin/audit";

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

function initialFeed(initialFilters: ActivityUrlFilters, page: ActivityPage): FeedState {
  return {
    rows: page.ok ? page.rows : [],
    cursor: page.ok ? page.nextCursor : null,
    hidden: page.ok ? (page.counts?.hidden ?? 0) : 0,
    status: page.ok ? { kind: "idle" } : { kind: "failed", code: page.code, more: false },
    shown: { filters: initialFilters, query: "" },
  };
}

export function useActivityReader(initialFilters: ActivityUrlFilters, initialPage: ActivityPage) {
  const [filters, setFilters] = useState<ActivityUrlFilters>(initialFilters);
  const [query, setQuery] = useState("");
  const [feed, setFeed] = useState<FeedState>(() => initialFeed(initialFilters, initialPage));
  const sequence = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  async function reload(nextFilters: ActivityUrlFilters, nextQuery: string) {
    setFeed((current) => ({ ...current, status: { kind: "loading" } }));
    const words = nextQuery.trim();
    const page = await read(nextFilters, words, null);
    if (page === null) return;
    setFeed({
      rows: page.ok ? page.rows : [],
      cursor: page.ok ? page.nextCursor : null,
      hidden: page.ok ? (page.counts?.hidden ?? 0) : 0,
      status: page.ok ? { kind: "idle" } : { kind: "failed", code: page.code, more: false },
      shown: { filters: nextFilters, query: words },
    });
  }

  async function readMore() {
    if (feed.cursor === null) return;
    setFeed((current) => ({ ...current, status: { kind: "more" } }));
    const page = await read(filters, query.trim(), feed.cursor);
    if (page === null) return;
    setFeed((current) =>
      page.ok
        ? {
            ...current,
            rows: [...current.rows, ...page.rows],
            cursor: page.nextCursor,
            status: { kind: "idle" },
          }
        : { ...current, status: { kind: "failed", code: page.code, more: true } },
    );
  }

  const clearPending = () => {
    if (settle.current !== null) clearTimeout(settle.current);
  };

  useEffect(() => clearPending, []);

  return {
    filters,
    query,
    rows: feed.rows,
    cursor: feed.cursor,
    hidden: feed.hidden,
    shown: feed.shown,
    idle: feed.status.kind === "idle",
    loading: feed.status.kind === "loading",
    loadingMore: feed.status.kind === "more",
    failed: feed.status.kind === "failed" && !feed.status.more ? feed.status.code : null,
    moreFailed: feed.status.kind === "failed" && feed.status.more,
    filtered: hasFilters(filters) || query.trim() !== "",
    readMore,
    applyFilters: (next: ActivityUrlFilters) => {
      clearPending();
      setFilters(next);
      writeAddress(next);
      void reload(next, query);
    },
    clearAll: () => {
      clearPending();
      setQuery("");
      setFilters({});
      writeAddress({});
      void reload({}, "");
    },
    search: (text: string) => {
      setQuery(text);
      clearPending();
      settle.current = setTimeout(() => {
        void reload(filters, text);
      }, SEARCH_SETTLE_MS);
    },
    retry: () => {
      void reload(filters, query);
    },
  };
}

export type ActivityReader = ReturnType<typeof useActivityReader>;
