import type { Metadata } from "next";

import { readDay, readWeek } from "@/domains/scheduling/server/calendar/grid";
import { readMonthSummary } from "@/domains/scheduling/server/calendar/month";
import { readWeekProvider } from "@/domains/scheduling/server/calendar/week-provider";
import { readProviderChoices } from "@/domains/scheduling/server/practice-lists";
import { requireRole } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import {
  parseDay,
  parseWeekStart,
  practiceDate,
  practiceWeekStart,
} from "@/platform/time/week-calendar";
import { ScheduleDayView } from "@/portal/screens/schedule/day/schedule-day";
import { scheduleDayFor } from "@/portal/screens/schedule/day/schedule-day-model";
import {
  providerChoice,
  scheduleWeekFor,
  weekProviderIds,
} from "@/portal/screens/schedule/grid/schedule-week-model";
import {
  parseMonth,
  practiceMonth,
  scheduleMonthFor,
} from "@/portal/screens/schedule/month/schedule-model";
import { ScheduleMonthView } from "@/portal/screens/schedule/month/schedule-month";
import { ScheduleEmpty, ScheduleWeekView } from "@/portal/screens/schedule/week/schedule-week";

export const metadata: Metadata = {
  title: "Schedule | Staff portal",
};

type SearchParams = Record<string, string | string[] | undefined>;

/* The Schedule opens on its month view (issue #343): how many visits each
   practice day still has open, for every provider and location. `?month=`
   picks the month; anything the schedule cannot read falls back to the
   practice's current month. `?view=week` is one provider's week, or up to
   three side by side (issue #345). `?view=day&date=` is every provider
   working one date (issue #351), and `&reschedule=` opens one of its
   visits ready to move. A failed read throws to the portal's error
   surface, never an empty grid. */
export default async function SchedulePage({
  searchParams,
}: Readonly<{ searchParams: Promise<SearchParams> }>) {
  const session = await requireRole("staff");
  const params = await searchParams;
  if (params.view === "week") return <WeekPage actor={session} params={params} />;
  if (params.view === "day") {
    const day = await readDay(session, parseDay(params.date) ?? practiceDate(new Date()));
    if (!day.ok) throw new Error("The schedule could not be read.");
    return (
      <ScheduleDayView
        view={scheduleDayFor(day)}
        admin={session.role === "admin"}
        reschedule={typeof params.reschedule === "string" ? params.reschedule : null}
      />
    );
  }
  const month = parseMonth(params.month) ?? practiceMonth(new Date());
  const summary = await readMonthSummary(session, month);
  if (!summary.ok) throw new Error("The schedule could not be read.");
  return <ScheduleMonthView view={scheduleMonthFor(summary)} />;
}

/* The week of one provider, or up to three compared; weekProviderIds
   says which. Anything inactive or unknown in the URL falls back. */
async function WeekPage({
  actor,
  params,
}: Readonly<{
  actor: Actor;
  params: Readonly<Record<string, string | readonly string[] | undefined>>;
}>) {
  const [choices, remembered] = await Promise.all([
    readProviderChoices(actor),
    readWeekProvider(actor),
  ]);
  if (!choices.ok) throw new Error("The schedule could not be read.");
  const active = choices.items.map((provider) => providerChoice(provider));
  if (active.length === 0) return <ScheduleEmpty />;

  const providerIds = weekProviderIds({
    activeIds: active.map((provider) => provider.id),
    providers: params.providers,
    provider: params.provider,
    remembered: remembered.ok ? remembered.providerId : null,
  });

  const weekStart = parseWeekStart(params.week) ?? practiceWeekStart(new Date());
  const week = await readWeek(actor, { weekStart, providerIds });
  if (!week.ok) throw new Error("The schedule could not be read.");
  return <ScheduleWeekView view={scheduleWeekFor(week)} catalog={active} />;
}
