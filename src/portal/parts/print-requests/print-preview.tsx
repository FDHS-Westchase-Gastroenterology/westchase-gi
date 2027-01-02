"use client";

import { startTransition, useEffect, useRef, useState } from "react";

import { PlainButton } from "@/design/ui/button";
import { readFullRecord } from "@/domains/requests/actions";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { readOutcome } from "@/portal/parts/request-record/use-record-read";
import type { ReadOutcome } from "@/portal/parts/request-record/use-record-read";

import { RequestPrintPage } from "./request-print-page";

import "./print-requests.css";
import "@/portal/parts/request-filters/request-filters.css";

/* The Print sheet's preview (issue #332, P1–P3): the highlighted row's
   page exactly as the print route renders it, scaled onto a tinted pane.
   HIG Split views: the highlighted row drives the detail pane. */

/* Arrow keys can cross a dozen rows in a second, and server actions run one
   at a time, so a row is read once the highlight rests on it this long. */
const SETTLE_MS = 90;

/** The highlighted line's record, read once per version for the life of the
    open sheet. A read that lands after the highlight moved on is kept: the
    row is one arrow key away. */
interface PreviewReadState {
  /** Null while the highlighted row's record is being read. */
  readonly read: ReadOutcome | null;
  /** Forget a failed read so the row is read again. */
  readonly retry: () => void;
}

export function usePreviewRead(line: Readonly<HomeLine> | null): PreviewReadState {
  const id = line?.id ?? null;
  const key = line === null ? null : `${line.id}:${line.version}`;
  const [reads, setReads] = useState<ReadonlyMap<string, ReadOutcome>>(() => new Map());
  const inFlight = useRef(new Set<string>());
  const cached = key === null ? false : reads.has(key);

  useEffect(() => {
    if (id === null || key === null || cached || inFlight.current.has(key)) {
      return undefined;
    }
    const timer = setTimeout(() => {
      inFlight.current.add(key);
      startTransition(async () => {
        const read = readOutcome(await readFullRecord(id).catch(() => null));
        inFlight.current.delete(key);
        setReads((current) => new Map(current).set(key, read));
      });
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [id, key, cached]);

  const retry = () => {
    if (key === null) return;
    setReads((current) => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  };

  return { read: key === null ? null : (reads.get(key) ?? null), retry };
}

export function PrintPreview({
  line,
  read,
  page,
  total,
  leftOut,
  printedAt,
  printedBy,
  onRetry,
}: Readonly<{
  line: Readonly<HomeLine> | null;
  read: ReadOutcome | null;
  /** The row's page in the packet; a left-out row shows the page it would be. */
  page: number;
  total: number;
  leftOut: boolean;
  printedAt: string;
  printedBy: string | null;
  onRetry: () => void;
}>) {
  if (line === null) {
    return (
      <div className="wgi-print-preview" data-testid="print-preview">
        <p className="text-[0.875rem] text-wgi-muted">Nothing to preview</p>
      </div>
    );
  }
  return (
    <figure
      className="wgi-print-preview"
      data-testid="print-preview"
      data-left-out={leftOut || undefined}
    >
      {/* One sheet for every row: blank while the record is read, and the
          page fades in when it lands (print-requests.css). */}
      <div className="wgi-print-paper" data-state={read?.kind ?? "loading"}>
        {read?.kind === "record" ? (
          <div className="wgi-print-paper-scale" aria-hidden="true">
            <RequestPrintPage
              record={read.record}
              index={page}
              total={total}
              printedAt={printedAt}
              printedBy={printedBy}
            />
          </div>
        ) : null}
        {read?.kind === "unavailable" ? (
          <div className="wgi-print-paper-note" role="status">
            <p>The preview couldn&rsquo;t load.</p>
            <PlainButton className="wgi-empty-clear" onClick={onRetry}>
              Try again
            </PlainButton>
          </div>
        ) : null}
        {read?.kind === "gone" ? (
          <div className="wgi-print-paper-note" role="status">
            <p>This request is no longer in the portal. Reload Home for the current line.</p>
          </div>
        ) : null}
      </div>
      <figcaption>
        {leftOut ? "Left out" : `Request ${page} of ${total}`} ·{" "}
        <span data-ui-redact="patient-name">{line.name}</span>
      </figcaption>
    </figure>
  );
}
