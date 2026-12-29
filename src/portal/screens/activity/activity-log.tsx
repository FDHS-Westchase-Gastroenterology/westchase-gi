"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import type { ReactNode } from "react";

import type {
  ActivityCategory,
  ActivityFailureCode,
  ActivityPage,
  ActivityUrlFilters,
} from "@/domains/activity/contract/activity-contracts";
import type { StaffRole } from "@/platform/session/roles";

import {
  ActivityFeed,
  ActivityFilterBar,
  ActivityHeader,
  ActivityHiddenLine,
} from "./activity-log-parts";
import type { ActivityProvider } from "./activity-log-parts";
import { useActivityReader } from "./activity-reader";

import "./activity-log.css";

/* The Activity log (issue #357; Figma section 14, U1): every change the
   team made, newest first, one sentence a row, under the Schedule's kind of
   header. The chips, the provider and the dates live in the address, so a
   filtered log can be shared and survives a reload; the search lives only
   in the reader's state (activity-reader.ts) and goes to the server in a
   POST body, never in an address, a log line or storage. Each change of
   filter or search starts the list over from the newest row; scrolling to
   the end reads the next page (HIG Loading: the rows already shown stay,
   dimmed, until the new ones arrive). The server decides what a viewer may
   see; these chips only mirror it. */

export type { ActivityProvider } from "./activity-log-parts";

/** The chips' order, as the frame draws it. */
const CHIP_ORDER = [
  "appointments",
  "requests",
  "schedule",
  "settings",
  "sign_ins",
] as const satisfies readonly ActivityCategory[];

/** The screen reader's line: what the list holds now. */
function statusLine(loading: boolean, failed: ActivityFailureCode | null, count: number): string {
  if (loading) return "Loading changes";
  if (failed !== null) return "";
  return `${String(count)} ${count === 1 ? "change" : "changes"} shown`;
}

export function ActivityLog({
  initialFilters,
  initialPage,
  role,
  now,
  today,
  providers,
  children,
}: Readonly<{
  initialFilters: ActivityUrlFilters;
  initialPage: ActivityPage;
  role: StaffRole;
  now: string;
  today: string;
  providers: readonly ActivityProvider[];
  /** What follows the list on the page: an administrator's Technical record. */
  children?: ReactNode;
}>) {
  const log = useActivityReader(initialFilters, initialPage);
  const { rows, cursor, hidden, loading, failed } = log;
  const sentinel = useRef<HTMLDivElement>(null);
  const at = new Date(now);
  const categories = role === "admin" ? CHIP_ORDER : CHIP_ORDER.filter((c) => c !== "settings");

  /* The end of the list in view reads the next page, once per cursor. When
     something follows the list (an administrator's Technical record), the
     list grows only on Load more, so scrolling down can still reach it. */
  const autoLoad = children === undefined || children === null;
  const onSentinel = useEffectEvent(() => {
    if (log.idle) void log.readMore();
  });
  useEffect(() => {
    const node = sentinel.current;
    if (!autoLoad || node === null || cursor === null) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onSentinel();
      },
      { rootMargin: "320px 0px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [autoLoad, cursor]);

  return (
    <div className="portal-page wgi-activity" data-testid="activity-log">
      <ActivityHeader query={log.query} onSearch={log.search} />
      <ActivityFilterBar
        filters={log.filters}
        categories={categories}
        providers={providers}
        today={today}
        onApply={log.applyFilters}
      />
      {hidden > 0 && failed === null && rows.length > 0 ? (
        <ActivityHiddenLine hidden={hidden} onClear={log.clearAll} />
      ) : null}
      <p role="status" className="sr-only">
        {statusLine(loading, failed, rows.length)}
      </p>
      <ActivityFeed log={log} at={at} sentinel={sentinel} />
      {children}
    </div>
  );
}
