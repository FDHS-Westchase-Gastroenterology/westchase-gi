"use client";

import type { PopoverController } from "@/design/ui/controllers";
import { Popover, PopoverArrow, PopoverContent } from "@/design/ui/popover";
import { NARROW_QUERY, useMediaQuery } from "@/design/use-media-query";
import type {
  AppointmentCell,
  WeekOpenCell,
} from "@/portal/screens/schedule/grid/schedule-week-model";
import { useSchedulePeople } from "@/portal/screens/schedule/records/schedule-people";

import { AppointmentCard } from "./week-appointment-card";
import { useUndoLanded } from "./week-card-parts";
import type { DoneHandler } from "./week-card-parts";
import { OpenTimeCard } from "./week-open-card";

import "@/portal/screens/schedule/week/schedule-week.css";

/* The week view's click cards (issue #345; Figma section 08, H3 and H4).
   One popover serves every cell, pointing at it from beside it with an
   arrow (HIG Popovers): Escape or a click outside closes it and focus
   returns to the cell.

   - An appointment opens its card: the patient, a status badge, when,
     who, where and a phone link, then the commands its status allows —
     Check in on today's scheduled visits, Reschedule, and More for the
     rest. A finished or past visit opens read-only. "Open full record ›"
     opens Home's full-record sheet on the request the visit was booked
     from, and shows only when there is one.
   - Reschedule and Cancel turn the card over in place: a day and its open
     starts for the same provider and office, or a reason (and, while the
     request workflow manages the visit, when to call again).
   - An open time opens a booking card for that provider, office and start
     with the practice's reference visit type: find the patient, then
     Book.

   A command that lands closes the card, the portal toast confirms it and
   the week re-reads; one that fails keeps the card open and says why.

   A phone has no room beside a cell, where the card ran off the screen: there
   it opens under the cell, or over it, and scrolls inside what the window
   leaves (schedule-week.css). */

export type WeekCardPayload =
  | {
      readonly kind: "appointment";
      readonly cell: Pick<AppointmentCell, "id" | "name">;
      /** Opens the card ready to move the visit, when something sent staff here to do that. */
      readonly face?: "reschedule";
    }
  | { readonly kind: "open"; readonly cell: WeekOpenCell };

/** The one card a view's cells share, opened on a cell through `card`. */
export function WeekCardPopover({ card }: Readonly<{ card: PopoverController<WeekCardPayload> }>) {
  const { openRecord } = useSchedulePeople();
  const landed = useUndoLanded();
  const narrow = useMediaQuery(NARROW_QUERY);
  const onDone: DoneHandler = (change, said) => {
    card.close();
    landed(change, said);
  };
  return (
    <Popover controller={card}>
      <PopoverContent<WeekCardPayload>
        className="wgi-week-card"
        paint="card"
        side={narrow ? "bottom" : "right"}
        sideOffset={narrow ? 6 : 10}
        arrowPadding={14}
      >
        {({ payload }) =>
          payload === undefined ? null : (
            <>
              {/* A card that scrolls would cut its arrow. */}
              {narrow ? null : <PopoverArrow />}
              {payload.kind === "appointment" ? (
                <AppointmentCard
                  key={`${payload.cell.id}:${payload.face ?? "details"}`}
                  cell={payload.cell}
                  face={payload.face}
                  onDone={onDone}
                  onOpenRecord={(patient, appointmentId, keyed) => {
                    card.close();
                    openRecord(patient, appointmentId, keyed);
                  }}
                />
              ) : (
                <OpenTimeCard key={payload.cell.key} cell={payload.cell} onDone={onDone} />
              )}
            </>
          )
        }
      </PopoverContent>
    </Popover>
  );
}
