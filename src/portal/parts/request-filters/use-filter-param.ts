"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import {
  readActiveFilters,
  withParam,
  writeActiveFilters,
} from "@/domains/requests/contract/filters";
import type { ActiveFilter, FilterKey } from "@/domains/requests/contract/filters/types";

/* Provider-less hooks (brief §4.3): a filter's value is a pure function of
   the current search params, so this needs no context. Writes go through the
   native History API — Next keeps `useSearchParams` in sync — so toggling a
   filter never round-trips the server; the list is already client-side. */

function replaceSearch(pathname: string, search: string): void {
  window.history.replaceState(null, "", search === "" ? pathname : `${pathname}?${search}`);
}

/** What the bar needs: the ordered pill list plus the one mutation every editor shares. */
export interface ActiveFilterControls {
  readonly active: ActiveFilter[];
  readonly setParam: (key: FilterKey, raw: string | null) => void;
  readonly clearAll: () => void;
}

export function useActiveFilters(): ActiveFilterControls {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();

  const active = useMemo(() => readActiveFilters(search), [search]);

  const setParam = useCallback(
    (key: FilterKey, raw: string | null) => {
      const next = withParam(readActiveFilters(window.location.search), key, raw);
      replaceSearch(pathname, writeActiveFilters(window.location.search, next));
    },
    [pathname],
  );

  const clearAll = useCallback(() => {
    replaceSearch(pathname, writeActiveFilters(window.location.search, []));
  }, [pathname]);

  return { active, setParam, clearAll };
}
