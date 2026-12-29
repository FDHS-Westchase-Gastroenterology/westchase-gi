import type { ReactNode } from "react";

import { ScheduleNavigation } from "@/portal/screens/schedule/navigation/schedule-toolbar";
import { SchedulePeople } from "@/portal/screens/schedule/records/schedule-people";

/* The Schedule's three views share one record sheet (schedule-people.tsx)
   and the move between them (schedule-toolbar.tsx), held here so they
   outlive a change of view. */
export default function ScheduleLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <ScheduleNavigation>
      <SchedulePeople>{children}</SchedulePeople>
    </ScheduleNavigation>
  );
}
