"use client";

import { useEffect, useRef, useState } from "react";

/* How long after a popover closes the next trigger still opens at once. */
const WARM_MS = 300;

/**
 * The hover delay of one popover served by a run of triggers: the first
 * opens once a pointer has rested on it, and while one is open, or just
 * closed, the next opens at once, so sweeping across the run is one gesture.
 */
export function useWarmDelay(rest: number) {
  const [warm, setWarm] = useState(false);
  const cooling = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      window.clearTimeout(cooling.current);
    },
    [],
  );
  return {
    delay: warm ? 0 : rest,
    onOpenChange: (open: boolean) => {
      window.clearTimeout(cooling.current);
      if (open) setWarm(true);
      else
        cooling.current = window.setTimeout(() => {
          setWarm(false);
        }, WARM_MS);
    },
  };
}
