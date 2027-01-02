import { startTransition, useEffect, useRef, useState } from "react";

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

/** Retains the last non-null value so a closing sheet/popover can finish its exit animation. */
export function useRetained<T>(value: T | null): readonly [T | null, () => void] {
  const [shown, setShown] = useState(value);
  if (value !== null && value !== shown) setShown(value);
  return [
    shown,
    () => {
      setShown(null);
    },
  ] as const;
}

/** Runs `read(input)` whenever `key` changes (skipping when `key === null`), dropping stale replies. */
export function useLiveRead<Input, Answer extends object>(
  read: (input: Input) => Promise<Answer>,
  input: Input,
  key: string | null,
  onLand?: (answer: Answer | null) => void,
) {
  const [state, setState] = useState<{
    readonly key: string;
    readonly answer: Answer | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reads, setReads] = useState(0);
  const latest = useRef({ read, input, onLand });
  useEffect(() => {
    latest.current = { read, input, onLand };
  });

  useEffect(() => {
    if (key === null) return undefined;
    return readWhileLive(latest.current.read, latest.current.input, (answer) => {
      setState({ key, answer });
      if (answer !== null) setReads((count) => count + 1);
      latest.current.onLand?.(answer);
    });
  }, [key, attempt]);

  const settled = key !== null && state?.key === key;
  return {
    loading: key !== null && !settled,
    answer: settled ? state.answer : undefined,
    reads,
    retry: () => {
      setState(null);
      setAttempt((count) => count + 1);
    },
    refresh: () => {
      setAttempt((count) => count + 1);
    },
  };
}
