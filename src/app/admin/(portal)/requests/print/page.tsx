import type { Metadata } from "next";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { recordAudit } from "@/domains/activity/server/audit";
import {
  prepareIdRequestPrintPacket,
  prepareStatusRequestPrintPacket,
} from "@/domains/requests/server/request-print";
import { requireRole } from "@/platform/session/auth";
import { packetChoice, retryHref } from "@/portal/parts/print-requests/packet-choice";
import type { PacketChoice } from "@/portal/parts/print-requests/packet-choice";
import { PrintPacket } from "@/portal/parts/print-requests/print-packet";
import {
  InvalidPrintList,
  MissingRequest,
  PrintUnavailable,
} from "@/portal/parts/print-requests/print-packet-states";

export const metadata: Metadata = {
  title: "Print appointment requests | Staff portal",
};

export const dynamic = "force-dynamic";

async function preparePacket(choice: Readonly<PacketChoice>) {
  return choice.kind === "ids"
    ? prepareIdRequestPrintPacket(choice.ids)
    : prepareStatusRequestPrintPacket(choice.statuses);
}

/* The audit row is written before any patient detail renders: a packet whose
   audit failed is a packet that never printed. Returns whether it was written. */
async function auditPacket(
  actorEmail: string,
  choice: Readonly<PacketChoice>,
  requestIds: readonly string[],
): Promise<boolean> {
  try {
    await recordAudit({
      actorEmail,
      action: AUDIT_ACTIONS.REQUESTS_PRINT_NEW,
      entity: "requests",
      entityId: null,
      detail: {
        row_count: requestIds.length,
        status_filter: choice.kind === "status" ? choice.statuses.join(",") : null,
        request_ids: [...requestIds],
      },
    });
    return true;
  } catch {
    return false;
  }
}

export default async function PrintNewRequestsPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ auto?: string; ids?: string | string[]; status?: string | string[] }>;
}>) {
  const session = await requireRole("staff");
  const params = await searchParams;
  const choice = packetChoice(params);
  if (choice === null) return <InvalidPrintList />;

  const newOnly = choice.kind === "status" && choice.newOnly;
  const packet = await preparePacket(choice);
  if (!packet.ok && packet.reason === "missing") return <MissingRequest />;
  if (!packet.ok) return <PrintUnavailable retry={retryHref(choice)} newOnly={newOnly} />;

  const audited = await auditPacket(
    session.email,
    choice,
    packet.records.map((record) => record.id),
  );
  if (!audited) return <PrintUnavailable newOnly={newOnly} />;

  return (
    <PrintPacket
      choice={choice}
      records={packet.records}
      preparedAt={packet.preparedAt}
      printedBy={session.displayName === "" ? session.email : session.displayName}
      autoStart={params.auto === "1"}
    />
  );
}
