import { useState } from "react";

/** State that shows a change at once, and goes back to the server's `value` when `version`
    moves on. A value the server keeps no version for is its own version. */
export function useServerValue<Value>(value: Value, version: string | number | boolean | null) {
  const [seen, setSeen] = useState(version);
  const [shown, setShown] = useState(value);
  if (seen !== version) {
    setSeen(version);
    setShown(value);
  }
  return [shown, setShown] as const;
}
