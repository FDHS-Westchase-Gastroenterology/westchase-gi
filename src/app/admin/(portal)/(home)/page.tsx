import { randomUUID } from "node:crypto";

import { countUndelivered } from "@/domains/notifications/server/intake-notification";
import { readHomeList } from "@/domains/requests/server/home-list";
import { requireRole } from "@/platform/session/auth";
import { fullDay } from "@/platform/time/week-calendar";
import { PortalReleaseHomeAnnouncement } from "@/portal/parts/shell/releases/portal-release-briefing";
import { HomeWorkbench } from "@/portal/screens/home/dashboard/home-workbench";
import { staffGreeting, timeOfDayGreeting } from "@/portal/screens/home/staff-greeting";

/* Home is the practice's call list, reshaped per the redesign brief: the
   header it always had, then a filter bar and one flat, attention-ordered
   list. The server assembles every display string against a single clock so
   SSR and hydration agree; the client only filters what is already here. */
export default async function AdminHomePage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ request?: string | string[] }>;
}>) {
  const session = await requireRole("staff");
  const { request } = await searchParams;
  const now = new Date();

  /* A failed read is never an empty day, and one unavailable number
     suppresses itself instead of blanking the work. */
  const [list, undelivered] = await Promise.all([
    readHomeList(session, { linked: request, now }),
    countUndelivered(now),
  ]);

  return (
    <HomeWorkbench
      greeting={staffGreeting(timeOfDayGreeting(now), session.displayName)}
      date={fullDay(now)}
      lines={list.lines}
      nowMs={now.getTime()}
      closedCapped={list.closedCapped}
      addRequestKey={randomUUID()}
      printedBy={session.displayName === "" ? session.email : session.displayName}
      deliveryFailureCount={undelivered === 0 ? null : undelivered}
      announcements={<PortalReleaseHomeAnnouncement />}
    />
  );
}
