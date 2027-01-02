import { useEffect, useMemo, useState } from "react";

import { readWhileLive, useRetained } from "@/design/live-read";
import { readFullRecord } from "@/domains/requests/actions";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import type { FullRecord } from "@/domains/requests/contract/record";

import { recordSections } from "./record-sections";
import type { RecordSections } from "./record-sections";

export type ReadOutcome =
  | { readonly kind: "record"; readonly record: FullRecord }
  | { readonly kind: "gone" }
  | { readonly kind: "unavailable" };

export function readOutcome(
  result: Awaited<ReturnType<typeof readFullRecord>> | null,
): ReadOutcome {
  if (result?.ok === true) return { kind: "record", record: result.record };
  return { kind: result?.code === "not_found" ? "gone" : "unavailable" };
}

export interface RecordRead {
  readonly shown: Readonly<HomeLine> | null;
  readonly outcome: ReadOutcome | null;
  readonly loaded: { readonly record: FullRecord; readonly sections: RecordSections } | null;
  readonly retry: () => void;
  readonly refresh: () => void;
  readonly release: () => void;
}

export function useRecordRead(line: Readonly<HomeLine> | null): RecordRead {
  const [shown, clearShown] = useRetained(line);
  const id = line?.id ?? null;
  const version = line?.version ?? null;
  const [read, setRead] = useState<{ id: string; outcome: ReadOutcome } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (id === null || version === null) return undefined;
    return readWhileLive(readFullRecord, id, (result) => {
      setRead({ id, outcome: readOutcome(result) });
    });
  }, [id, version, attempt]);

  const outcome = read !== null && read.id === shown?.id ? read.outcome : null;
  const record = outcome?.kind === "record" ? outcome.record : null;
  const loaded = useMemo(
    () => (record === null ? null : { record, sections: recordSections(record) }),
    [record],
  );

  return {
    shown,
    outcome,
    loaded,
    retry: () => {
      setRead(null);
      setAttempt((count) => count + 1);
    },
    refresh: () => {
      setAttempt((count) => count + 1);
    },
    release: () => {
      clearShown();
      setRead(null);
    },
  };
}
