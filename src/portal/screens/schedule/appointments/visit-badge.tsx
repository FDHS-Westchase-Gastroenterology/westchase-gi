import type { ComponentProps } from "react";

import { Badge } from "@/design/ui/badge";
import type { WeekAppointmentStatus } from "@/domains/scheduling/contract/appointment-card";

const VISIT_BADGE = {
  scheduled: { label: "Scheduled", variant: "settled" },
  checked_in: { label: "Checked in", variant: "current" },
  completed: { label: "Done", variant: "quiet" },
  no_show: { label: "No-show", variant: "attention" },
  cancelled: { label: "Cancelled", variant: "quiet" },
} as const satisfies Record<
  WeekAppointmentStatus,
  { readonly label: string; readonly variant: ComponentProps<typeof Badge>["variant"] }
>;

/** A visit's status, in the paint Home's badges wear. */
export function VisitBadge({
  status,
  size = "line",
  className,
}: Readonly<{ status: WeekAppointmentStatus; size?: "line" | "card"; className?: string }>) {
  const { label, variant } = VISIT_BADGE[status];
  return (
    <Badge variant={variant} size={size} className={className}>
      {label}
    </Badge>
  );
}
