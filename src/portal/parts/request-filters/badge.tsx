import { cn } from "cn";

import { STATUS_WORDS } from "@/domains/requests/contract/filters";
import type { RequestStatus } from "@/domains/requests/contract/workflow";

import "./request-filters.css";

export function LineStatusBadge({
  status,
  className,
}: Readonly<{ status: RequestStatus; className?: string }>) {
  return (
    <span data-slot="badge" className={cn("wgi-badge", `wgi-badge-${status}`, className)}>
      {STATUS_WORDS[status]}
    </span>
  );
}
