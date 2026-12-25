import { cn } from "cn";

import { STATUS_WORDS } from "@/domains/requests/contract/filters";
import type { RequestStatus } from "@/domains/requests/contract/workflow";

import "./request-filters.css";

/* Fresh conversion of the stock registry Badge for the home dashboard
   (portal-home-redesign-brief §4.5): the shadcn `outline` shell repainted
   through the portal bridge, one paint per status. The word always rides
   with the color — a stamp never speaks in color alone. Paints live in
   request-filters.css under `.wgi-badge*`. It is not ui/badge: that stamp is a full pill
   at 0.8125rem, and this one has 7.5px corners at 15px. */

const STATUS_CLASS = {
  new: "wgi-badge-new",
  contacted: "wgi-badge-contacted",
  scheduled: "wgi-badge-scheduled",
  closed: "wgi-badge-closed",
} as const satisfies Record<RequestStatus, string>;

function LineStatusBadge({
  status,
  className,
}: Readonly<{ status: RequestStatus; className?: string }>) {
  return (
    <span data-slot="badge" className={cn("wgi-badge", STATUS_CLASS[status], className)}>
      {STATUS_WORDS[status]}
    </span>
  );
}

export { LineStatusBadge };
