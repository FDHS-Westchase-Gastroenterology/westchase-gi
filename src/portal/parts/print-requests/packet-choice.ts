import {
  isNewOnlyPrintSelection,
  parsePrintIdSelection,
  parsePrintStatusSelection,
  printPacketHref,
  printPacketIdsHref,
} from "@/domains/requests/contract/print-selection";
import type { RequestStatus } from "@/domains/requests/contract/workflow";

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
