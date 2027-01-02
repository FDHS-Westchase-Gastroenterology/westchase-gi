"use client";

import Link from "next/link";
import type { ReactNode, RefObject } from "react";

import { ChevronRight } from "@/design/icons";
import { useRetained } from "@/design/live-read";
import { Button } from "@/design/ui/button";
import { Popover, PopoverContent } from "@/design/ui/popover";
import type { FullRecord } from "@/domains/requests/contract/record";
import { SHEET_FOOT } from "@/portal/parts/request-record/sheet-coexistence";
import type { RecordRead } from "@/portal/parts/request-record/use-record-read";

import { cameToUs } from "./patient-record-model";

/* Shared schedule-sheet building blocks: loading/error states, request origin, and the foot
   popover card shared by patient and request sheets. */

export function SheetSkeleton({
  label,
  rows = ["section-title", "detail-row", "detail-value"],
}: Readonly<{ label: string; rows?: readonly string[] }>) {
  return (
    <div className="wgi-sheet-skeleton" role="status">
      <span className="sr-only">{label}</span>
      {rows.map((kind, index) => (
        // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- static skeleton placeholders
        <i key={index} data-stands-for={kind} />
      ))}
    </div>
  );
}

export function SheetState({
  title,
  note,
  alert = true,
  onRetry,
}: Readonly<{ title: string; note?: string; alert?: boolean; onRetry?: () => void }>) {
  return (
    <div className="wgi-sheet-state" role={alert ? "alert" : "status"}>
      <p className="wgi-sheet-state-title">{title}</p>
      {note === undefined ? null : <p className="wgi-sheet-state-note">{note}</p>}
      {onRetry === undefined ? null : (
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** The body while there is no record: a skeleton during the read, then why it produced none. */
export function RequestUnread({ read }: Readonly<{ read: RecordRead }>) {
  const { outcome } = read;
  if (outcome === null) return <SheetSkeleton label="Loading the request" />;
  const gone = outcome.kind === "gone";
  return (
    <SheetState
      title={gone ? "This request no longer exists." : "The request could not be loaded."}
      onRetry={gone ? undefined : read.retry}
    />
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
      <p className="flex items-baseline justify-between gap-4 text-[0.875rem] leading-5 text-wgi-name">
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

/** Popover card anchored beside a sheet foot, retaining its payload while closing. */
export function SheetFootCard<T extends { readonly keyed: boolean }>({
  value,
  footRef,
  returnFocus,
  onClose,
  children,
}: Readonly<{
  value: T | null;
  footRef?: RefObject<HTMLElement | null>;
  returnFocus: (shown: T) => HTMLElement | null;
  onClose: () => void;
  children: (shown: T) => ReactNode;
}>) {
  const [shown, clearShown] = useRetained(value);
  return (
    <Popover
      open={value !== null}
      onOpenChange={(next, details) => {
        if (next) return;
        const { event } = details;
        if (
          details.reason === "outside-press" &&
          event?.target instanceof Element &&
          footRef?.current?.contains(event.target) === true
        ) {
          details.cancel();
          return;
        }
        if (details.reason === "escape-key" && value !== null) {
          returnFocus(value)?.focus({ preventScroll: true });
        }
        onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) clearShown();
      }}
    >
      {shown === null ? null : (
        <PopoverContent
          className="wgi-record-card wgi-sheet-card"
          paint="card"
          anchor={SHEET_FOOT}
          side="left"
          align="end"
          sideOffset={12}
          motion={shown.keyed ? "none" : "wgi"}
          finalFocus={() => returnFocus(shown)}
        >
          {children(shown)}
        </PopoverContent>
      )}
    </Popover>
  );
}
