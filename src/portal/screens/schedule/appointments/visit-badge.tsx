import { cn } from "cn";
import type { ComponentProps } from "react";

import { Badge } from "@/design/ui/badge";
import type { WeekAppointmentStatus } from "@/domains/scheduling/contract/appointment-card";

import "@/portal/parts/request-filters/request-filters.css";

/* Scheduled wears Home's scheduled paint (the .wgi-badge paints in
   request-filters.css), so a booking looks the same on both; a patient who is here is
   current, and a visit that is over recedes. */
const VISIT_BADGE = {
  scheduled: { label: "Scheduled", variant: "settled", paint: "wgi-badge-scheduled" },
  checked_in: { label: "Checked in", variant: "current", paint: "wgi-badge-contacted" },
  completed: { label: "Done", variant: "quiet", paint: "wgi-badge-closed" },
  no_show: { label: "No-show", variant: "attention", paint: "wgi-badge-new" },
  cancelled: { label: "Cancelled", variant: "quiet", paint: "wgi-badge-closed" },
} as const satisfies Record<
  WeekAppointmentStatus,
  {
    readonly label: string;
    readonly variant: ComponentProps<typeof Badge>["variant"];
    readonly paint: string;
  }
>;

/** A visit's status, in the paint Home's badges wear. */
export function VisitBadge({
  status,
  className,
}: Readonly<{ status: WeekAppointmentStatus; className?: string }>) {
  const { label, variant, paint } = VISIT_BADGE[status];
  return (
    <Badge variant={variant} className={cn("wgi-badge", className, paint)}>
      {label}
    </Badge>
  );
}
