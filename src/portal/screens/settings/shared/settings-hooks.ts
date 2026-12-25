import { useRouter } from "next/navigation";
import { useState } from "react";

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
