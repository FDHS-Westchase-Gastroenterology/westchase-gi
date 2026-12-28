import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/design/ui/table";
import { activityHref } from "@/domains/activity/contract/activity-contracts";
import type { ActivityUrlFilters } from "@/domains/activity/contract/activity-contracts";
import { readTechnicalRecord } from "@/domains/activity/server/technical-record";
import { PORTAL_RELEASE_BRIEFING } from "@/domains/releases/contract";
import { getPortalReleaseEngagement } from "@/domains/releases/server/release-engagement";
import { formatReceived } from "@/domains/requests/contract/format";
import type { Actor } from "@/platform/session/auth";
import { technicalRecordHref } from "@/portal/screens/activity/activity-model";
import { ReleaseEngagementSection } from "@/portal/screens/activity/releases/release-engagement";

import { TechnicalRecordPager, TechnicalRecordSummary } from "./technical-record-pager";

/* Administrators only: who opened the release briefing, then the stored actions, 100 a page. */

const NOTE = "mt-4 text-[0.9rem] text-[var(--color-muted-ink)]";
const NOTHING_READ = { entries: [], total: 0, totalPages: Infinity, offset: 0 } as const;

export async function TechnicalRecord({
  actor,
  filters,
  page,
}: Readonly<{
  actor: Actor;
  filters: ActivityUrlFilters;
  page: number;
}>) {
  const [record, releaseEngagement] = await Promise.all([
    readTechnicalRecord(actor, page),
    getPortalReleaseEngagement(PORTAL_RELEASE_BRIEFING.id),
  ]);
  const { entries, total, totalPages, offset } = record.ok ? record : NOTHING_READ;
  if (page > totalPages) {
    redirect(technicalRecordHref(activityHref(filters), totalPages));
  }
  const firstShown = total === 0 ? 0 : offset + 1;
  const lastShown = offset + entries.length;

  return (
    <>
      <ReleaseEngagementSection engagement={releaseEngagement} />
      <section aria-labelledby="technical-record-heading" className="mt-6">
        <h2
          id="technical-record-heading"
          className="text-[1.05rem] font-black text-[var(--color-ink)]"
        >
          Technical record
        </h2>
        <p className="mt-1.5 max-w-[65ch] text-[0.9rem] leading-relaxed text-[var(--color-muted-ink)]">
          The exact stored actions behind the log, for administrators.
        </p>
        {entries.length === 0 ? (
          <p className={NOTE}>
            {record.ok
              ? "Nothing is stored yet."
              : "The record could not be read right now. Reload the page to try again."}
          </p>
        ) : (
          <div
            role="region"
            aria-labelledby="technical-record-heading"
            tabIndex={0}
            className="mt-4 overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-white"
          >
            <Table data-testid="audit-table" className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Entity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-[var(--color-muted-ink)]">
                      {formatReceived(entry.at, true)}
                    </TableCell>
                    <TableCell className="font-bold text-[var(--color-ink)]">
                      {entry.actor}
                    </TableCell>
                    <TableCell>
                      <code className="rounded bg-[var(--color-mint)] px-2 py-0.5 text-[0.85rem] text-[var(--color-teal-ink)]">
                        {entry.action}
                      </code>
                    </TableCell>
                    <TableCell className="text-[var(--color-body)]">
                      {entry.entity}
                      {entry.entityId !== null && entry.entityId !== "" ? (
                        <span className="ml-1.5 text-[0.8rem] text-[var(--color-muted-ink)]">
                          {entry.entityId.slice(0, 8)}…
                        </span>
                      ) : null}
                      {entry.outside !== null ? (
                        <span className="mt-0.5 block text-[0.8rem] text-[var(--color-muted-ink)]">
                          {entry.outside.target} · Outcome {entry.outside.outcome}
                        </span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {total > 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <TechnicalRecordSummary renderKey={`${page}\n${total}\n${firstShown}\n${lastShown}`}>
              Showing {firstShown}–{lastShown} of {total}
            </TechnicalRecordSummary>
            <Suspense fallback={null}>
              <TechnicalRecordPager page={page} totalPages={totalPages} />
            </Suspense>
          </div>
        ) : null}
      </section>
    </>
  );
}
