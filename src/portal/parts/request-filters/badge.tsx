import type { ComponentProps } from "react";

import { Badge } from "@/design/ui/badge";
import { STATUS_WORDS } from "@/domains/requests/contract/filters";
import type { RequestStatus } from "@/domains/requests/contract/workflow";

const STATUS_VARIANT = {
  new: "attention",
  contacted: "current",
  scheduled: "settled",
  closed: "quiet",
} as const satisfies Record<RequestStatus, ComponentProps<typeof Badge>["variant"]>;

export function LineStatusBadge({
  status,
  size = "line",
  className,
}: Readonly<{ status: RequestStatus; size?: "line" | "card"; className?: string }>) {
  return (
    <Badge variant={STATUS_VARIANT[status]} size={size} className={className}>
      {STATUS_WORDS[status]}
    </Badge>
  );
}
