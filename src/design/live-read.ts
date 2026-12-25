import { startTransition } from "react";

/* An effect that loads something when its inputs change asks here. The read
   starts at once, as a transition, and its answer is dropped when the inputs
   change or the component leaves before it lands. */

/** Calls `read(input)` and hands its answer to `land`, unless the effect that asked was cleaned up
    first. A read that throws, or an answer `land` throws on, lands as `null`; an answer is an
    object, so `null` is never one. Returns that cleanup. The answer lands in the same turn it
    would have in `await read(input)` written at the call. */
export function readWhileLive<Input, Answer extends object>(
  read: (input: Input) => Promise<Answer>,
  input: Input,
  land: (answer: Answer | null) => void,
): () => void {
  let live = true;
  startTransition(async () => {
    try {
      // react-doctor-disable-next-line react-doctor/async-defer-await -- the guard below is the staleness check, not a hoistable precondition: `live` is falsified only by the cleanup, which runs while the read is in flight
      const answer = await read(input);
      if (live) land(answer);
    } catch {
      if (live) land(null);
    }
  });
  return () => {
    live = false;
  };
}

/** `readWhileLive` once `restMs` pass without a cleanup, so a run of typing sends one read. */
export function readAfterRest<Input, Answer extends object>(
  restMs: number,
  read: (input: Input) => Promise<Answer>,
  input: Input,
  land: (answer: Answer | null) => void,
): () => void {
  let drop: (() => void) | null = null;
  const timer = window.setTimeout(() => {
    drop = readWhileLive(read, input, land);
  }, restMs);
  return () => {
    window.clearTimeout(timer);
    drop?.();
  };
}
