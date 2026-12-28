import { useEffect, useMemo, useState } from "react";

import { readWhileLive } from "@/design/live-read";
import { readFullRecord } from "@/domains/requests/actions";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import type { FullRecord } from "@/domains/requests/contract/record";

import { recordSections } from "./record-sections";
import type { RecordSections } from "./record-sections";

/* The sheet's read of one record: when it happens, what it produced, and how
   staff ask again. It sits apart from the sheet because its lifecycle is its
   own — it follows the list's line and that line's version, not the sheet's
   open state, so a save on the card refreshes the sheet beside it. */

export type ReadOutcome =
  | { readonly kind: "record"; readonly record: FullRecord }
  | { readonly kind: "gone" }
  | { readonly kind: "unavailable" };

/** What a read produced; null is a read that never answered. */
export function readOutcome(
  result: Awaited<ReturnType<typeof readFullRecord>> | null,
): ReadOutcome {
  if (result?.ok === true) return { kind: "record", record: result.record };
  return { kind: result?.code === "not_found" ? "gone" : "unavailable" };
}

export interface RecordRead {
  /** The line of the record on screen. It stays while the sheet leaves, so
      the exit plays on the record it showed; `release` lets go of it. */
  readonly shown: Readonly<HomeLine> | null;
  /** The read of the record on screen, or null while it is in flight or
      belongs to a record the sheet has since left. */
  readonly outcome: ReadOutcome | null;
  /** The record and what the sheet says of it, when the read produced one. */
  readonly loaded: { readonly record: FullRecord; readonly sections: RecordSections } | null;
  /** Ask again, which is what Retry does after a read that failed. */
  readonly retry: () => void;
  /** Read again after a change the line's version does not carry (a note),
      keeping what is on screen until the new read lands. */
  readonly refresh: () => void;
  /** Let go of the read. The sheet calls this once it has finished leaving,
      not the moment it is asked to close: while it exits it still shows the
      record it opened with. */
  readonly release: () => void;
}

export function useRecordRead(line: Readonly<HomeLine> | null): RecordRead {
  const [shown, setShown] = useState(line);
  if (line !== null && line !== shown) setShown(line);
  const id = line?.id ?? null;
  const version = line?.version ?? null;
  const [read, setRead] = useState<{ id: string; outcome: ReadOutcome } | null>(null);
  const [attempt, setAttempt] = useState(0);

  /* The record is read on open, again when the list's line for it changes
     version (the card saved) or Retry is pressed, and once more on the next
     open. A read that lands after the sheet moved on is dropped. */
  useEffect(() => {
    if (id === null || version === null) return undefined;
    return readWhileLive(readFullRecord, id, (result) => {
      setRead({ id, outcome: readOutcome(result) });
    });
  }, [id, version, attempt]);

  /* A read is the sheet's only while it is a read of the record on screen:
     one that lands for a record already left is not shown. */
  const outcome = read !== null && read.id === shown?.id ? read.outcome : null;
  const record = outcome?.kind === "record" ? outcome.record : null;
  const loaded = useMemo(
    () => (record === null ? null : { record, sections: recordSections(record) }),
    [record],
  );

  function retry(): void {
    setRead(null);
    setAttempt((count) => count + 1);
  }

  function refresh(): void {
    setAttempt((count) => count + 1);
  }

  function release(): void {
    setShown(null);
    setRead(null);
  }

  return { shown, outcome, loaded, retry, refresh, release };
}
