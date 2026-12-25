import { startTransition } from "react";

/* An effect that loads something when its inputs change asks here. The read
   starts at once, as a transition, and its answer is dropped when the inputs
   change or the component leaves before it lands. */

/** Starts `read` and hands its answer to `land`, unless the effect that asked was cleaned up first.
    A read that throws lands as `null`. Returns that cleanup. */
export function readWhileLive<T>(
  read: () => Promise<T>,
  land: (answer: T | null) => void,
): () => void {
  let live = true;
  startTransition(async () => {
    let answer: T | null;
    try {
      // react-doctor-disable-next-line react-doctor/async-defer-await -- the guard below is the staleness check, not a hoistable precondition: `live` is falsified only by the cleanup, which runs while the read is in flight
      answer = await read();
    } catch {
      answer = null;
    }
    if (live) land(answer);
  });
  return () => {
    live = false;
  };
}

/** `readWhileLive` once `restMs` pass without a cleanup, so a run of typing sends one read. */
export function readAfterRest<T>(
  restMs: number,
  read: () => Promise<T>,
  land: (answer: T | null) => void,
): () => void {
  let drop: (() => void) | null = null;
  const timer = window.setTimeout(() => {
    drop = readWhileLive(read, land);
  }, restMs);
  return () => {
    window.clearTimeout(timer);
    drop?.();
  };
}
