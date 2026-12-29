import Link from "next/link";
import type { ReactNode } from "react";

import { Printer } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { STATUS_LABELS } from "@/domains/requests/contract/format";
import { formatStatusList } from "@/domains/requests/contract/print-selection";
import type { PacketChoice } from "@/domains/requests/contract/print-selection";
import type { FullRecord } from "@/domains/requests/contract/record";
import { practiceFormat } from "@/platform/time/week-calendar";
import {
  PortalFeedbackMessage,
  PortalFeedbackProvider,
} from "@/portal/parts/shell/feedback/portal-feedback";
import { Page, PageHeader } from "@/portal/parts/shell/page-header";

import { PrintPacketControls } from "./print-controls";
import { RequestPrintPage } from "./request-print-page";

const BACK = { href: "/admin", label: "Home" } as const;

const HOME_LINK = (
  <Link href="/admin" data-slot="button" className={buttonVariants()}>
    Go to Home
  </Link>
);

/* A packet that was not prepared: no patient detail was shown, and no request changed. */
function NoPacket({
  title,
  role,
  children,
  actions = HOME_LINK,
}: Readonly<{
  title: string;
  role?: "alert";
  children: ReactNode;
  actions?: ReactNode;
}>) {
  return (
    <Page>
      <PageHeader back={BACK} title={title} />
      <section className="portal-empty-state" role={role}>
        {children}
        <div>{actions}</div>
      </section>
    </Page>
  );
}

export function PrintUnavailable({
  retry,
  newOnly,
}: Readonly<{ retry?: string; newOnly: boolean }>) {
  return (
    <NoPacket
      role="alert"
      title="Printing isn’t available right now"
      actions={
        retry === undefined ? undefined : (
          <>
            <Link href={retry} prefetch={false} data-slot="button" className={buttonVariants()}>
              Try again
            </Link>
            <Link
              href={newOnly ? "/admin?status=new" : "/admin"}
              data-slot="button"
              className={buttonVariants({ variant: "outline" })}
            >
              Go to Home
            </Link>
          </>
        )
      }
    >
      <h2>The packet wasn’t prepared</h2>
      <p>Nothing was shown or changed. If it fails again, work from Home and report it.</p>
    </NoPacket>
  );
}

export function InvalidPrintList() {
  return (
    <NoPacket role="alert" title="That print list isn’t valid">
      <h2>Choose what to print again</h2>
      <p>Print requests on Home builds the list.</p>
    </NoPacket>
  );
}

export function MissingRequest() {
  return (
    <NoPacket role="alert" title="A chosen request is gone">
      <h2>Choose the requests again</h2>
      <p>One request in this list no longer exists, so nothing was prepared.</p>
    </NoPacket>
  );
}

const referenceTime = practiceFormat({
  month: "long",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZoneName: "short",
});

const requestCount = (count: number) => `${count} ${count === 1 ? "request" : "requests"}`;

/** The packet: what was prepared and when, then a page a request. Printing is the page's one
    command; the audit entry was written before any of it rendered (requests/print/page.tsx). */
export function PrintPacket({
  choice,
  records,
  preparedAt,
  printedBy,
  autoStart,
}: Readonly<{
  choice: PacketChoice;
  records: readonly FullRecord[];
  preparedAt: string;
  printedBy: string;
  autoStart: boolean;
}>) {
  const newOnly = choice.kind === "status" && choice.newOnly;
  const count = records.length;
  const statusList =
    choice.kind === "status" ? formatStatusList(choice.statuses, STATUS_LABELS) : "";
  if (count === 0) {
    return (
      <NoPacket title="Nothing to print">
        <Printer aria-hidden="true" />
        <h2>No {statusList} requests right now</h2>
        <p>The list may have changed since you chose them.</p>
      </NoPacket>
    );
  }

  return (
    <PortalFeedbackProvider>
      <Page>
        <PageHeader
          className="print-hide"
          back={newOnly ? { href: "/admin?status=new", label: "Home" } : BACK}
          title={`Print ${requestCount(count)}`}
          actions={<PrintPacketControls autoStart={autoStart} />}
        />
        {/* What the packet is, and the rules paper works by, said once where paper is made: the
            portal stays the record. Quiet, because they are always true. */}
        <div className="portal-print-about print-hide">
          <p className="portal-print-meta">
            <span>Prepared {referenceTime(preparedAt)}</span>
            <span>{choice.kind === "ids" ? "Chosen requests" : statusList}</span>
            <span>{count === 1 ? "1 page" : `${count} pages`}, oldest first</span>
          </p>
          <p className="portal-print-note">
            <strong>Paper is a snapshot.</strong> Printing changes no request, and notes on paper
            don’t update the portal. If the pages sit, check Home before handing them out.
          </p>
        </div>
        <PortalFeedbackMessage source="print-packet" testId="print-packet-feedback" />

        <section
          className="portal-print-packet"
          aria-label={
            newOnly ? "New appointment request print packet" : "Appointment request print packet"
          }
        >
          {records.map((record, index) => (
            <RequestPrintPage
              key={record.id}
              record={record}
              index={index + 1}
              total={count}
              printedAt={preparedAt}
              printedBy={printedBy}
            />
          ))}
        </section>
      </Page>
    </PortalFeedbackProvider>
  );
}
