import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";

import { buttonVariants } from "@/design/ui/button-variants";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { AddAppointmentDialog } from "@/portal/parts/add-request/add-appointment-dialog";
import { PrintRequestsSheet } from "@/portal/parts/print-requests/print-requests-sheet";

import { HomeDashboard } from "./home-dashboard";

import "@/portal/screens/home/home.css";

/* THESIS: Home is a working list under the header it already has. The header
   — greeting as small print, the date as the headline, Print requests
   and Add request opposite, the rule beneath — is kept verbatim; below
   the rule sits the filter bar, then one flat, attention-ordered list whose
   whole state lives in the URL (portal-home-redesign-brief §1, §3.3).

   ONE LIST, NO SECTIONS. The old New / Call Again groups do not survive.
   Filters are the organizing principle; state moved into the lines — each
   line's status badge and amber stamp carry its standing, so the page never
   pre-sorts lines into boxes to communicate it.

   OWN-WORLD: the reference's bones — density, one-line rows, the filter bar
   — painted entirely with the portal's tokens through the bridge. Amber only
   as a stamp, teal only as working ink, mint the only tint. */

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
  addRequestKey,
}: Readonly<{
  greeting: string;
  date: string;
  /** Server-generated, so adding from the line cannot duplicate a request. */
  addRequestKey: string;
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
    <section aria-labelledby="home-heading" className="portal-sheet wgi-home">
      <header className="portal-sheet-head">
        <div>
          <h1
            id="home-heading"
            data-testid="home-greeting"
            tabIndex={-1}
            className="flex flex-col gap-(--ps-1)"
          >
            <span className="portal-sheet-greeting">{greeting}</span>{" "}
            <span className="text-(length:--wgi-day-size,var(--pt-xl)) leading-[1.1] font-[var(--font-body),Arial,sans-serif] font-bold tracking-[-0.015em] text-wgi-name">
              {date}
            </span>
          </h1>
        </div>
        <div className="portal-sheet-commands print-hide">
          <PrintRequestsSheet
            lines={lines}
            nowMs={nowMs}
            closedCapped={closedCapped}
            printedBy={printedBy}
          />
          <AddAppointmentDialog idempotencyKey={addRequestKey} />
        </div>
      </header>
      {announcements}
      {lines === null ? (
        <div
          data-testid="queue-overview-unavailable"
          className="mt-(--ps-8) rounded-(--radius) border border-line-2 bg-(--portal-surface) p-(--ps-6)"
        >
          <h2 className="text-(length:--pt-lg) font-extrabold tracking-[-0.015em] text-ink">
            Today&rsquo;s calls could not load.
          </h2>
          <p className="mt-(--ps-2) max-w-[68ch] text-(length:--pt-sm) leading-[1.6] text-body">
            This is not an empty day. Reload Home to read the live line before calling.
          </p>
          <Link
            href="/admin"
            data-slot="button"
            className={cn(
              buttonVariants(),
              "mt-(--ps-4) min-h-11 text-(length:--pt-sm) font-semibold",
            )}
          >
            Reload Home
          </Link>
        </div>
      ) : (
        <HomeDashboard lines={lines} nowMs={nowMs} closedCapped={closedCapped} />
      )}
      {deliveryFailureCount !== null ? (
        <p data-testid="delivery-failure-warning" className="portal-sheet-alert">
          <strong>
            {deliveryFailureCount === 1
              ? "A notification email from the last 24 hours was not confirmed as sent."
              : `${deliveryFailureCount} notification emails from the last 24 hours were not confirmed as sent.`}
          </strong>{" "}
          The queue remains the system of record.{" "}
          <Link href="/admin/help#something-wrong">See what to check</Link>
        </p>
      ) : null}{" "}
      {recoveryCount !== null ? (
        <p data-testid="recovery-warning" className="portal-sheet-alert">
          <strong>
            {recoveryCount === 1
              ? "One change or record needs attention."
              : `${recoveryCount} changes or records need attention.`}
          </strong>{" "}
          <Link href="/admin/audit#needs-attention">See what to do</Link>
        </p>
      ) : null}
    </section>
  );
}
