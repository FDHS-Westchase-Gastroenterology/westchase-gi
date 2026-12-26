"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { ChevronDown } from "@/design/icons";
import { createPopoverController, createTooltipController } from "@/design/ui/controllers";
import { Tooltip, TooltipContent } from "@/design/ui/tooltip";
import { rememberWeekProvider } from "@/domains/scheduling/actions";
import { dayHref, weekHref } from "@/portal/parts/shell/schedule-links";
import { WeekCardPopover } from "@/portal/screens/schedule/appointments/week-cards";
import type { WeekCardPayload } from "@/portal/screens/schedule/appointments/week-cards";
import type {
  ScheduleWeek,
  WeekProviderChoice,
} from "@/portal/screens/schedule/grid/schedule-week-model";
import {
  ScheduleDateNav,
  ScheduleToolsWithShortcuts,
  usePendingSection,
} from "@/portal/screens/schedule/navigation/schedule-toolbar";

import { createLevelAnchor } from "./level-anchor";
import { WeekGrid } from "./week-grid";
import type { Grid, TipPayload } from "./week-grid";
import { WeekProviderMenu } from "./week-provider-menu";

import "./schedule-week.css";
import "@/portal/screens/schedule/schedule.css";

/* The Schedule's week view (issue #345; Figma Ypf9ohpRcGWF5C9T9bSvWW,
   section 08, W1–W2 and H2–H8): one provider's week, or up to three
   providers side by side in lanes. Days without hours fold to a strip.

   - The provider menu in the title switches the week in place, or opens
     the compare picker (week-provider-menu.tsx).
   - A click on an appointment opens its card; a click on an open time
     opens the booking card (week-cards.tsx). One popover serves every
     cell through a controller, so only one card is ever open, and it points
     at its cell without covering it (HIG Popovers).
   - In compare mode the cells are too narrow for the visit type, so a
     resting pointer or keyboard focus shows the full line in a tooltip;
     a lane label names its provider and a click shows that provider's
     week alone.
   - Tab moves through the cells in reading order, a day at a time, top
     to bottom; Enter or Space opens a cell's card.

   The page is the week read the server rendered; the now line is the
   only part that follows the browser's clock. */

/* ---- The page ---- */

function tipLines({ payload }: Readonly<{ payload: TipPayload | undefined }>) {
  return payload?.lines.map((line) => (
    <span key={line} className="block">
      {line}
    </span>
  ));
}

/** The Schedule before the practice has a provider to show. */
export function ScheduleEmpty() {
  return (
    <section className="wgi-schedule">
      <h1 className="wgi-schedule-title">Schedule</h1>
      <p className="wgi-schedule-message">No providers yet.</p>
    </section>
  );
}

export function ScheduleWeekView({
  view,
  catalog,
}: Readonly<{ view: ScheduleWeek; catalog: readonly WeekProviderChoice[] }>) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const pendingSection = usePendingSection();
  const [tip] = useState(() => createTooltipController<TipPayload>());
  const [band] = useState(() => createTooltipController<TipPayload>());
  const [level] = useState(createLevelAnchor);
  const [bandSide, setBandSide] = useState<TipPayload["side"]>("bottom");
  const [card] = useState(() => createPopoverController<WeekCardPayload>());
  const grid: Grid = { view, baseId, tip, band, level, card };

  return (
    <section className="wgi-schedule wgi-week" aria-labelledby={titleId} {...pendingSection}>
      <WeekHeader view={view} catalog={catalog} titleId={titleId} />
      <WeekGrid grid={grid} />
      <Tooltip controller={tip}>
        <TooltipContent<TipPayload> side="top" className="wgi-week-tip">
          {tipLines}
        </TooltipContent>
      </Tooltip>
      {/* A strip or an Off lane runs the grid's height, so its tooltip
          stands where the pointer came to rest (H5, H8). */}
      <Tooltip
        controller={band}
        onOpenChange={() => {
          setBandSide(band.getPayload()?.side ?? "bottom");
        }}
        onPayloadChange={() => {
          setBandSide(band.getPayload()?.side ?? "bottom");
        }}
      >
        <TooltipContent<TipPayload> anchor={level.anchor} side={bandSide} className="wgi-week-tip">
          {tipLines}
        </TooltipContent>
      </Tooltip>
      <WeekCardPopover card={card} />
    </section>
  );
}

/* ---- The header: provider menu, week range, and the view switch ---- */

function WeekHeader({
  view,
  catalog,
  titleId,
}: Readonly<{ view: ScheduleWeek; catalog: readonly WeekProviderChoice[]; titleId: string }>) {
  const router = useRouter();

  return (
    <header className="wgi-schedule-head">
      <div className="wgi-schedule-nav wgi-week-nav">
        <div className="wgi-week-heading">
          <h1 id={titleId} className="wgi-schedule-title">
            <WeekProviderMenu
              view={view}
              catalog={catalog}
              onShowOne={(providerId) => {
                void rememberWeekProvider(providerId);
                router.push(weekHref(view.weekStart, [providerId]));
              }}
              onCompare={(ids) => {
                router.push(weekHref(view.weekStart, ids));
              }}
            >
              {view.title}
              <ChevronDown width={24} height={24} className="wgi-week-trigger-chevron" />
            </WeekProviderMenu>
          </h1>
          {view.subtitle === null ? null : <p className="wgi-week-subtitle">{view.subtitle}</p>}
        </div>
        <div className="wgi-week-controls">
          <p className="wgi-week-range">{view.range}</p>
          <ScheduleDateNav
            previous={view.previous}
            next={view.next}
            todayHref={view.todayHref}
            unit="week"
          />
        </div>
      </div>
      <ScheduleToolsWithShortcuts
        value="week"
        targets={{
          today: view.todayHref,
          next: view.next,
          previous: view.previous,
          /* Today when this week holds it, else the week's first day with hours. */
          day: dayHref(
            view.columns.some((column) => column.today)
              ? null
              : (view.columns.find((column) => column.kind === "day")?.date ?? view.weekStart),
          ),
          week: null,
          month: view.monthHref,
        }}
      />
    </header>
  );
}
