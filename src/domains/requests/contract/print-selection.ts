import { requestIdSchema } from "./record";
import { parseRequestStatus } from "./workflow";
import type { RequestStatus } from "./workflow";

const NEW_PRINT_PACKET_HREF = "/admin/requests/print";

/** The most requests one chosen-ids packet may name. */
export const PRINT_ID_LIMIT = 100;

type PrintStatusSelection = readonly RequestStatus[] | "default" | "invalid";

function isStatusTokenList(raw: string | readonly string[]): raw is readonly string[] {
  return Array.isArray(raw);
}

function statusTokens(raw: string | readonly string[]): string[] {
  const values = isStatusTokenList(raw) ? [...raw] : [raw];
  return values.flatMap((value) => value.split(",").map((part) => part.trim()));
}

export function parsePrintStatusSelection(
  raw: string | readonly string[] | undefined,
): PrintStatusSelection {
  if (raw === undefined) return "default";
  const tokens = statusTokens(raw);
  const unique: RequestStatus[] = [];
  const seen = new Set<RequestStatus>();
  for (const token of tokens) {
    if (token === "") continue;
    const status = parseRequestStatus(token);
    if (status === null) return "invalid";
    if (seen.has(status)) continue;
    seen.add(status);
    unique.push(status);
  }
  return unique.length === 0 ? "invalid" : unique;
}

/**
 * The `ids` query parameter: comma-separated request ids, repeated or not.
 * Duplicates collapse to their first position. Null when the parameter is
 * absent, empty, names more than PRINT_ID_LIMIT requests, or holds anything
 * that is not a request id, so a bad list never prints part of itself.
 */
export function parsePrintIdSelection(
  raw: string | readonly string[] | undefined,
): string[] | null {
  if (raw === undefined) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const token of statusTokens(raw)) {
    const parsed = requestIdSchema.safeParse(token);
    if (!parsed.success) return null;
    const id = parsed.data.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids.length === 0 || ids.length > PRINT_ID_LIMIT ? null : ids;
}

export function printPacketIdsHref(ids: readonly string[], auto = true): string {
  const params = new URLSearchParams({ ids: ids.join(",") });
  if (auto) params.set("auto", "1");
  return `${NEW_PRINT_PACKET_HREF}?${params.toString().replaceAll("%2C", ",")}`;
}

export function isNewOnlyPrintSelection(selection: PrintStatusSelection): boolean {
  return (
    selection === "default" ||
    (Array.isArray(selection) && selection.length === 1 && selection[0] === "new")
  );
}

export function printPacketHref(statuses: readonly RequestStatus[], auto = true): string {
  const params = new URLSearchParams();
  if (!(statuses.length === 1 && statuses[0] === "new")) {
    params.set("status", statuses.join(","));
  }
  if (auto) params.set("auto", "1");
  const query = params.toString();
  return query === "" ? NEW_PRINT_PACKET_HREF : `${NEW_PRINT_PACKET_HREF}?${query}`;
}

export function formatStatusList(
  statuses: readonly RequestStatus[],
  labels: Readonly<Record<RequestStatus, string>>,
): string {
  const names = statuses.map((status) => labels[status]);
  if (names.length === 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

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
