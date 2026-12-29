import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";

import { CircleAlert } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { PrintRequestsSheet } from "@/portal/parts/print-requests/print-requests-sheet";
import { AddRequestButton } from "@/portal/parts/shell/commands/add-request-button";
import { Page, PageHeader } from "@/portal/parts/shell/page-header";

import { HomeDashboard } from "./home-dashboard";

import "@/portal/screens/home/home.css";

/* THESIS: Home is a working list under the header every page wears: the
   date as the title, the greeting beside it as small print, Print requests
   and Add request opposite. Below it sits whatever needs attention before the calls
   do, then the filter bar and one flat, attention-ordered list whose whole
   state lives in the URL (portal-home-redesign-brief §1, §3.3).

   ONE LIST, NO SECTIONS. Filters are the organizing principle; state lives
   in the lines: each line's status badge and amber stamp carry its standing,
   so the page never pre-sorts lines into boxes to communicate it. */

export function HomeWorkbench({
  greeting,
  date,
  lines,
  nowMs,
  closedCapped,
  printedBy,
  deliveryFailureCount,
  recoveryCount,
  announcements,
}: Readonly<{
  greeting: string;
  date: string;
  /** Null when the queue read failed — never an empty day. */
  lines: readonly Readonly<HomeLine>[] | null;
  /** One server clock for every relative label on the page. */
  nowMs: number;
  closedCapped: boolean;
  /** The signed-in staff member, printed on each page's footer. */
  printedBy: string | null;
  deliveryFailureCount: number | null;
  /** What waits for an administrator; null for everyone else, and when there is nothing. */
  recoveryCount: number | null;
  announcements?: ReactNode;
}>) {
  return (
    <Page aria-labelledby="home-heading" className="wgi-home">
      <PageHeader
        titleId="home-heading"
        title={date}
        beside={
          <p className="portal-page-aside" data-testid="home-greeting">
            {greeting}
          </p>
        }
        actions={
          <>
            <PrintRequestsSheet
              lines={lines}
              nowMs={nowMs}
              closedCapped={closedCapped}
              printedBy={printedBy}
            />
            <AddRequestButton />
          </>
        }
      />
      {announcements}
      {/* What is wrong with the practice's work is said before the work, not under it. */}
      {recoveryCount === null && deliveryFailureCount === null ? null : (
        <div className="portal-notices">
          {recoveryCount === null ? null : (
            <p data-testid="recovery-warning" className="portal-notice">
              <CircleAlert aria-hidden="true" />
              <strong>
                {recoveryCount === 1
                  ? "1 change or record needs attention"
                  : `${recoveryCount} changes or records need attention`}
              </strong>
              <Link href="/admin/audit#needs-attention">Review</Link>
            </p>
          )}
          {deliveryFailureCount === null ? null : (
            <p data-testid="delivery-failure-warning" className="portal-notice">
              <CircleAlert aria-hidden="true" />
              <strong>
                {deliveryFailureCount === 1
                  ? "1 notification email from the last 24 hours wasn’t confirmed as sent"
                  : `${deliveryFailureCount} notification emails from the last 24 hours weren’t confirmed as sent`}
              </strong>
              <span>Every request is still on this list.</span>
              <Link href="/admin/help#something-wrong">What to check</Link>
            </p>
          )}
        </div>
      )}
      {lines === null ? (
        <div data-testid="queue-overview-unavailable" className="portal-sheet-notice">
          <h2>Today&rsquo;s calls could not load.</h2>
          <p>This is not an empty day. Reload Home to read the live line before calling.</p>
          <Link
            href="/admin"
            data-slot="button"
            className={cn(buttonVariants(), "portal-sheet-notice-action")}
          >
            Reload Home
          </Link>
        </div>
      ) : (
        <HomeDashboard lines={lines} nowMs={nowMs} closedCapped={closedCapped} />
      )}
    </Page>
  );
}
