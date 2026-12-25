import Link from "next/link";
import type { ReactNode } from "react";

import { ArrowRight, Printer } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { STATUS_LABELS } from "@/domains/requests/contract/format";
import {
  formatStatusList,
  isNewOnlyPrintSelection,
  parsePrintIdSelection,
  parsePrintStatusSelection,
  printPacketHref,
  printPacketIdsHref,
} from "@/domains/requests/contract/print-selection";
import type { FullRecord } from "@/domains/requests/contract/record";
import type { RequestStatus } from "@/domains/requests/contract/workflow";
import { practiceFormat } from "@/platform/time/week-calendar";
import { PortalFeedbackProvider } from "@/portal/parts/shell/feedback/portal-feedback";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import { PrintPacketControls } from "./print-controls";
import { RequestPrintPage } from "./request-print-page";

/* A packet is either the requests staff chose by id or every request in the
   chosen statuses. `ids` wins when both are present. */
export type PacketChoice =
  | { kind: "ids"; ids: readonly string[] }
  | { kind: "status"; statuses: readonly RequestStatus[]; newOnly: boolean };

export function packetChoice(
  params: Readonly<{ ids?: string | readonly string[]; status?: string | readonly string[] }>,
): PacketChoice | null {
  if (params.ids !== undefined) {
    const ids = parsePrintIdSelection(params.ids);
    return ids === null ? null : { kind: "ids", ids };
  }
  const selection = parsePrintStatusSelection(params.status);
  if (selection === "invalid") return null;
  return {
    kind: "status",
    statuses: selection === "default" ? ["new"] : selection,
    newOnly: isNewOnlyPrintSelection(selection),
  };
}

export function retryHref(choice: Readonly<PacketChoice>): string {
  return choice.kind === "ids"
    ? printPacketIdsHref(choice.ids, false)
    : printPacketHref(choice.statuses, false);
}

function PacketQueueLink({ newOnly }: Readonly<{ newOnly: boolean }>) {
  return (
    <Link
      href={newOnly ? "/admin?status=new" : "/admin"}
      data-slot="button"
      className={buttonVariants({ variant: "outline" })}
    >
      {newOnly ? "Open New requests" : "Open Home"}
      <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

const HOME_LINK = (
  <Link href="/admin" data-slot="button" className={buttonVariants()}>
    Back to Home
  </Link>
);

function NoPacket({
  title,
  description = "No patient details were shown and no appointment request changed.",
  role,
  children,
  actions = HOME_LINK,
}: Readonly<{
  title: string;
  description?: string;
  role?: "alert";
  children: ReactNode;
  actions?: ReactNode;
}>) {
  return (
    <>
      <PortalPageHeader
        back={{ href: "/admin", label: "Back to Home" }}
        title={title}
        description={description}
      />
      <section className="portal-empty-state" role={role}>
        {children}
        <div>{actions}</div>
      </section>
    </>
  );
}

export function PrintUnavailable({
  retry,
  newOnly,
}: Readonly<{ retry?: string; newOnly: boolean }>) {
  return (
    <NoPacket
      role="alert"
      title="Printing is temporarily unavailable"
      actions={
        retry === undefined ? undefined : (
          <>
            <Link href={retry} prefetch={false} data-slot="button" className={buttonVariants()}>
              Try again
            </Link>
            <PacketQueueLink newOnly={newOnly} />
          </>
        )
      }
    >
      <h2>Try preparing the packet again</h2>
      <p>
        The secure print service did not prepare a packet. Try again once. If it still fails,
        continue from Home so work is not blocked, then report the printing problem.
      </p>
    </NoPacket>
  );
}

export function InvalidPrintList() {
  return (
    <NoPacket role="alert" title="That print list is not valid">
      <h2>Choose what to print again</h2>
      <p>Use Print on Home to choose the appointment requests to print.</p>
    </NoPacket>
  );
}

export function MissingRequest() {
  return (
    <NoPacket role="alert" title="A chosen request is no longer available">
      <h2>Choose the requests again</h2>
      <p>
        At least one request in this list could not be found, so no packet was prepared. Return to
        Home and choose the requests to print again.
      </p>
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

function packetDescription(choice: Readonly<PacketChoice>, count: number, statusList: string) {
  if (choice.kind === "ids")
    return `${count} chosen ${count === 1 ? "request" : "requests"}, ordered oldest first for a fair paper handoff.`;
  return `${count} ${
    count === 1 ? "request was" : "requests were"
  } ${statusList} when this packet was prepared, ordered oldest first for a fair paper handoff.`;
}

/** The packet: what was prepared and when, the page count to confirm, then a page a request. */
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
      <NoPacket
        title={`No ${statusList} appointment requests to print`}
        description="None of those statuses had requests when this packet was prepared. No pages were created and no request changed."
      >
        <Printer className="h-7 w-7" />
        <h2>There is no {statusList} work to hand off</h2>
        <p>
          The live queue may have changed since you opened this window. Return to Home for the next
          task and the current queue.
        </p>
      </NoPacket>
    );
  }

  return (
    <PortalFeedbackProvider>
      <div className="print-hide">
        <PortalPageHeader
          back={{ href: "/admin", label: "Back to Home" }}
          title={newOnly ? "Print new appointment requests" : "Print appointment requests"}
          description={packetDescription(choice, count, statusList)}
          meta={
            <>
              <span>Prepared {referenceTime(preparedAt)}</span>
              <span>Secure clinic copy</span>
            </>
          }
        />
        <div className="portal-print-guidance">
          <strong>Confirm the page count before printing.</strong>
          <span>
            This is a time-stamped snapshot. If the packet sits unattended, compare it with the live
            queue before handing out the pages.
          </span>
        </div>
        <PrintPacketControls autoStart={autoStart} count={count} />
      </div>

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

      <div className="portal-print-follow-up print-hide">
        <p>
          Finished printing? Close this packet window, then return to the live queue before staff
          begin work. Paper notes do not update the portal.
        </p>
        <PacketQueueLink newOnly={newOnly} />
      </div>
    </PortalFeedbackProvider>
  );
}
