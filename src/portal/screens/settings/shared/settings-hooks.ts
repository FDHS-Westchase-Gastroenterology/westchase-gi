import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { showUndoToast } from "@/design/ui/undo-toast";
import type { UndoResult } from "@/design/ui/undo-toast";

/** Closes a dialog opened by query params (`?add=1`), preserving other params and scroll position. */
export function useLeaveAddress(...opened: readonly string[]) {
  const router = useRouter();
  return (next: Readonly<Record<string, string>> = {}) => {
    const address = new URL(window.location.href);
    for (const key of opened) address.searchParams.delete(key);
    for (const [key, value] of Object.entries(next)) address.searchParams.set(key, value);
    router.replace(`${address.pathname}${address.search}`, { scroll: false });
  };
}

/** Optimistic UI state that resyncs to the server's `value` whenever `version` moves on. */
export function useServerValue<Value>(value: Value, version: string | number | boolean | null) {
  const [seen, setSeen] = useState(version);
  const [shown, setShown] = useState(value);
  if (seen !== version) {
    setSeen(version);
    setShown(value);
  }
  return [shown, setShown] as const;
}

/** Optimistic UI state with an update helper that reverts to the server value on failure or settle. */
export function useOptimisticValue<Value>(value: Value, version: string | number | boolean | null) {
  const [shown, setShown] = useServerValue(value, version);

  function apply(next: Value, work: () => Promise<boolean>, alwaysReset = false) {
    setShown(next);
    void work().then(
      (ok) => {
        if (alwaysReset || !ok) setShown(value);
      },
      () => {
        setShown(value);
      },
    );
  }

  return [shown, apply, setShown] as const;
}

/** Prevents overlapping async form submissions and tracks the busy flag. */
export function useSubmitGuard(valid: boolean, onSubmit: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function submit() {
    if (!valid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onSubmit();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return {
    busy,
    submit: () => {
      void submit();
    },
  };
}

/** Shows the shared Undo toast and refreshes the route when the undo window settles. */
export function useUndoAction() {
  const router = useRouter();
  return (
    config: Readonly<{
      headline: string;
      detail: string | null;
      undo: () => Promise<UndoResult>;
    }>,
  ) => {
    showUndoToast({
      ...config,
      onSettled: () => {
        router.refresh();
      },
    });
  };
}
