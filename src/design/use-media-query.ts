"use client";

import { useCallback, useSyncExternalStore } from "react";

/** A phone: under the 48rem step the stylesheets share. Nothing fits beside its trigger there,
    so a popover that opens to one side opens over or under it instead. */
export const NARROW_QUERY = "(max-width: 47.99rem)";

/** Subscribes to a CSS media query; returns `false` on the server and during hydration. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => {
        list.removeEventListener("change", onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
