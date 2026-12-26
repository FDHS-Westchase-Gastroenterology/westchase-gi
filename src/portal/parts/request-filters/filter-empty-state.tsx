import Link from "next/link";

import { PlainButton } from "@/design/ui/button";
import { isDefaultView } from "@/domains/requests/contract/filters";
import type { ActiveFilter } from "@/domains/requests/contract/filters";
import { emptyStateMessage, requestCount } from "@/domains/requests/contract/home-line";
import type { HomeLine } from "@/domains/requests/contract/home-line";

import "./request-filters.css";

/* Why a filtered list is empty, in Home's words. Home's list and the Print
   sheet's table both say it, each over its own filters: the buttons act
   on whichever filters the caller hands in. `testIdPrefix` keeps the two
   apart while both are on screen. */

export function FilterEmptyState({
  lines,
  active,
  nowMs,
  testIdPrefix,
  onShowAll,
  onClear,
}: Readonly<{
  lines: readonly Readonly<HomeLine>[];
  active: readonly ActiveFilter[];
  nowMs: number;
  testIdPrefix: string;
  /** Take the Status pills off: the whole list. */
  onShowAll: () => void;
  onClear: () => void;
}>) {
  if (lines.length === 0) {
    return (
      <div
        className="wgi-empty"
        data-testid={`${testIdPrefix}-empty`}
        data-tour={`${testIdPrefix}-empty`}
      >
        <h2>No requests yet.</h2>
        <p>
          A website request lands here the moment a patient submits the form, and a contacted
          request comes back on the day staff set for it.
        </p>
      </div>
    );
  }
  if (isDefaultView(active)) {
    /* The list as it opens holds the work due now; an empty one is a
       caught-up desk, not a filter to debug. */
    return (
      <div
        className="wgi-empty"
        data-testid={`${testIdPrefix}-caught-up`}
        data-tour={`${testIdPrefix}-empty`}
      >
        <h2>Nothing to call right now.</h2>
        <p>
          No new requests and no calls due. {requestCount(lines.length)} wait on a later date or are
          already handled.
        </p>
        <PlainButton className="wgi-empty-clear" onClick={onShowAll}>
          Show all requests
        </PlainButton>
      </div>
    );
  }
  return (
    <div
      className="wgi-empty"
      data-testid={`${testIdPrefix}-no-results`}
      data-tour={`${testIdPrefix}-empty`}
    >
      <h2>No results</h2>
      <p>{emptyStateMessage(lines, active, nowMs)}</p>
      <PlainButton className="wgi-empty-clear" onClick={onClear}>
        Clear filters
      </PlainButton>
    </div>
  );
}

/** Said under a list that asks for Closed when the closed tail was cut at
    its fetch window (`closedTailCut`): Home's list and the Print sheet's
    table hold only the latest closed requests. The Schedule finds open
    requests only, so older closed ones are reached from the Activity log. */
export function ClosedTailNote() {
  return (
    <span className="wgi-list-note">
      Showing the latest closed requests —{" "}
      <Link href="/admin/audit?category=requests">older ones are in the Activity log</Link>.
    </span>
  );
}
