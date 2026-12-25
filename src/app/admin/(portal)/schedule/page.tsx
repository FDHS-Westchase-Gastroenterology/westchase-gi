import type { Metadata } from "next";

import { weekProviderIds } from "@/app/admin/(portal)/_shared/calendar/provider-params";
import { executeSchedulingOperation } from "@/domains/scheduling/server/service";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";
import {
  parseDay,
  parseWeekStart,
  practiceDate,
  practiceWeekStart,
} from "@/platform/time/week-calendar";

import { ScheduleDayView } from "./_day/schedule-day";
import { scheduleDayFor } from "./_day/schedule-day-model";
import { providerChoice, scheduleWeekFor } from "./_grid/schedule-week-model";
import { parseMonth, practiceMonth, scheduleMonthFor } from "./_month/schedule-model";
import { ScheduleMonthView } from "./_month/schedule-month";
import { ScheduleWeekView } from "./_week/schedule-week";

import "./schedule.css";

export const metadata: Metadata = {
  title: "Schedule | Staff portal",
};

type SearchParams = Record<string, string | string[] | undefined>;

/* The Schedule opens on its month view (issue #343): how many visits each
   practice day still has open, for every provider and location. `?month=`
   picks the month; anything the schedule cannot read falls back to the
   practice's current month. `?view=week` is one provider's week, or up to
   three side by side (issue #345). `?view=day&date=` is every provider
   working one date (issue #351). A failed read throws to the portal's
   error surface, never an empty grid. */
export default async function SchedulePage({
  searchParams,
}: Readonly<{ searchParams: Promise<SearchParams> }>) {
  const session = await requireRole("staff");
  const params = await searchParams;
  if (params.view === "week") return <WeekPage actor={session.id} params={params} />;
  if (params.view === "day") {
    const day = await executeSchedulingOperation(serviceClient(), session.id, {
      action: "day_schedule",
      date: parseDay(params.date) ?? practiceDate(new Date()),
      appointmentTypeId: null,
    });
    if (!day.ok || !("date" in day) || !("off" in day))
      throw new Error("The schedule could not be read.");
    return <ScheduleDayView view={scheduleDayFor(day)} admin={session.role === "admin"} />;
  }
  const month = parseMonth(params.month) ?? practiceMonth(new Date());
  const summary = await executeSchedulingOperation(serviceClient(), session.id, {
    action: "month_summary",
    month,
  });
  if (!summary.ok || !("referenceType" in summary) || !("month" in summary))
    throw new Error("The schedule could not be read.");
  return <ScheduleMonthView view={scheduleMonthFor(summary)} />;
}

/* The week of one provider, or up to three compared; weekProviderIds
   says which. Anything inactive or unknown in the URL falls back. */
async function WeekPage({
  actor,
  params,
}: Readonly<{
  actor: string;
  params: Readonly<Record<string, string | readonly string[] | undefined>>;
}>) {
  const db = serviceClient();
  const [catalog, remembered] = await Promise.all([
    executeSchedulingOperation(db, actor, {
      action: "catalog",
      entity: "provider",
      query: "",
      active: true,
      limit: 100,
      after: null,
    }),
    executeSchedulingOperation(db, actor, { action: "week_provider" }),
  ]);
  if (
    !catalog.ok ||
    !("entity" in catalog) ||
    catalog.entity !== "provider" ||
    !("items" in catalog)
  )
    throw new Error("The schedule could not be read.");
  const active = catalog.items.map((provider) => providerChoice(provider));
  if (active.length === 0)
    return (
      <section className="wgi-schedule">
        <h1 className="wgi-schedule-title">Schedule</h1>
        <p className="wgi-schedule-message">No providers yet.</p>
      </section>
    );

  const providerIds = weekProviderIds({
    activeIds: active.map((provider) => provider.id),
    providers: params.providers,
    provider: params.provider,
    remembered: remembered.ok && "remembered" in remembered ? remembered.providerId : null,
  });

  const weekStart = parseWeekStart(params.week) ?? practiceWeekStart(new Date());
  const week = await executeSchedulingOperation(db, actor, {
    action: "week_schedule",
    weekStart,
    providerIds,
    locationId: null,
    appointmentTypeId: null,
  });
  if (!week.ok || !("weekStart" in week)) throw new Error("The schedule could not be read.");
  return <ScheduleWeekView view={scheduleWeekFor(week)} catalog={active} />;
}
