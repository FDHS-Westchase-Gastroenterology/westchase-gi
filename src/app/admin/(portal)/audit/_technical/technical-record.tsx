import { redirect } from "next/navigation";
import { Suspense } from "react";

import { technicalRecordHref } from "@/app/admin/(portal)/audit/_activity/activity-model";
import { ReleaseEngagementSection } from "@/app/admin/(portal)/audit/_releases/release-engagement";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/design/ui/table";
import { activityHref } from "@/domains/activity/contract/activity-contracts";
import type { ActivityUrlFilters } from "@/domains/activity/contract/activity-contracts";
import {
  externalAuditSummary,
  readTechnicalRecord,
} from "@/domains/activity/server/technical-record-rows";
import { PORTAL_RELEASE_BRIEFING } from "@/domains/releases/contract/release-briefing-content";
import { getPortalReleaseEngagement } from "@/domains/releases/server/release-engagement";
import { formatReceived } from "@/domains/requests/contract/format";
import { displayNameOrEmail, fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import { serviceClient } from "@/platform/database/service-client";

import { TechnicalRecordPager, TechnicalRecordSummary } from "./technical-record-pager";

/* Administrators only: who opened the release briefing, then the stored audit rows, 100 a page. */

export async function TechnicalRecord({
  filters,
  page,
}: Readonly<{
  filters: ActivityUrlFilters;
  page: number;
}>) {
  const [{ entries, outcomes, total, totalPages, offset }, nameMap, releaseEngagement] =
    await Promise.all([
      readTechnicalRecord(page),
      fetchStaffNameMap(serviceClient()),
      getPortalReleaseEngagement(PORTAL_RELEASE_BRIEFING.id),
    ]);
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
          <p className="mt-4 text-[0.9rem] text-[var(--color-muted-ink)]">Nothing is stored yet.</p>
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
                {entries.map((entry) => {
                  const external = externalAuditSummary(entry, outcomes);
                  return (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap text-[var(--color-muted-ink)]">
                        {formatReceived(entry.at, true)}
                      </TableCell>
                      <TableCell className="font-bold text-[var(--color-ink)]">
                        {displayNameOrEmail(nameMap, entry.actor_email)}
                      </TableCell>
                      <TableCell>
                        <code className="rounded bg-[var(--color-mint)] px-2 py-0.5 text-[0.85rem] text-[var(--color-teal-ink)]">
                          {entry.action}
                        </code>
                      </TableCell>
                      <TableCell className="text-[var(--color-body)]">
                        {entry.entity}
                        {entry.entity_id !== null && entry.entity_id !== "" ? (
                          <span className="ml-1.5 text-[0.8rem] text-[var(--color-muted-ink)]">
                            {entry.entity_id.slice(0, 8)}…
                          </span>
                        ) : null}
                        {external ? (
                          <span className="mt-0.5 block text-[0.8rem] text-[var(--color-muted-ink)]">
                            {external.target} · Outcome {external.outcome}
                          </span>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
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
