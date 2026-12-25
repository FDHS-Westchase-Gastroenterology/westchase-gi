import Link from "next/link";
import type { ReactNode } from "react";

import { ChevronRight } from "@/design/icons";
import { Button } from "@/design/ui/button";
import type { FullRecord } from "@/domains/requests/contract/record";
import type { ReadOutcome } from "@/portal/parts/request-record/record-sections";

import { cameToUs } from "./patient-record-model";

/* What both schedule sheets, a patient's and a request's, show of a
   request they read: where the read stands until there is a record, then
   where the request came from. */

/** The body while there is no record: a skeleton during the read, then why
    it produced none. */
export function RequestUnread({
  outcome,
  onRetry,
}: Readonly<{
  /** Null while the read is in flight. */
  outcome: ReadOutcome | null;
  onRetry: () => void;
}>) {
  if (outcome === null) {
    return (
      <div className="wgi-sheet-skeleton" role="status">
        <span className="sr-only">Loading the request</span>
        <i data-stands-for="section-title" />
        <i data-stands-for="detail-row" />
        <i data-stands-for="detail-value" />
      </div>
    );
  }
  const gone = outcome.kind === "gone";
  return (
    <div className="wgi-sheet-state" role="alert">
      <p className="wgi-sheet-state-title">
        {gone ? "This request no longer exists." : "The request could not be loaded."}
      </p>
      {gone ? null : (
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Where the request came from, with the way to its history on Home. */
export function RequestOrigin({
  title,
  record,
  rowCount,
  children,
}: Readonly<{ title: string; record: FullRecord; rowCount: number; children?: ReactNode }>) {
  return (
    <section className="wgi-sheet-section" aria-labelledby="wgi-sheet-origin-label">
      <h3 id="wgi-sheet-origin-label" className="wgi-sheet-label">
        {title}
      </h3>
      <p className="wgi-sheet-origin">
        <span>{cameToUs(record)}</span>
        <Link href={`/admin?request=${record.id}`} className="wgi-sheet-history-link">
          History · {rowCount}
          <ChevronRight aria-hidden="true" />
        </Link>
      </p>
      {children}
    </section>
  );
}
