import { STATUS_LABELS } from "@/domains/requests/contract/format";
import { formatStatusList } from "@/domains/requests/contract/print-selection";
import type { FullRecord } from "@/domains/requests/contract/record";
import { PortalFeedbackProvider } from "@/portal/parts/shell/feedback/portal-feedback";
import { PortalPageHeader } from "@/portal/parts/shell/portal-page-header";

import type { PacketChoice } from "./packet-choice";
import { PrintPacketControls } from "./print-controls";
import { EmptyPacket, PacketQueueLink } from "./print-packet-states";
import { RequestPrintPage } from "./request-print-page";

const referenceTime = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "America/New_York",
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
  /** Opens the browser's print dialog as soon as the pages are ready. */
  autoStart: boolean;
}>) {
  const newOnly = choice.kind === "status" && choice.newOnly;
  const count = records.length;
  const statusList =
    choice.kind === "status" ? formatStatusList(choice.statuses, STATUS_LABELS) : "";
  if (count === 0) return <EmptyPacket statusList={statusList} />;
  const description = packetDescription(choice, count, statusList);

  return (
    <PortalFeedbackProvider>
      <div className="print-hide">
        <PortalPageHeader
          back={{ href: "/admin", label: "Back to Home" }}
          title={newOnly ? "Print new appointment requests" : "Print appointment requests"}
          description={description}
          meta={
            <>
              <span>Prepared {referenceTime.format(new Date(preparedAt))}</span>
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
