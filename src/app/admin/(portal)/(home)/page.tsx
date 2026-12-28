import { randomUUID } from "node:crypto";

import { countRecovery } from "@/domains/activity/server/recovery/recovery";
import { countUndelivered } from "@/domains/notifications/server/deliveries";
import { readHomeList } from "@/domains/requests/server/home-list";
import { requireRole } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";
import { fullDay, practiceMinute } from "@/platform/time/week-calendar";
import { PortalReleaseHomeAnnouncement } from "@/portal/parts/shell/releases/portal-release-briefing";
import { HomeWorkbench } from "@/portal/screens/home/dashboard/home-workbench";

const NON_PERSONAL_FIRST_TOKENS = new Set([
  "admin",
  "administrator",
  "portal",
  "staff",
  "system",
  "user",
]);

/** Practice-local greeting for Home; skips system-label display names. */
function homeGreeting(now: Date, displayName: string): string {
  const minutes = practiceMinute(now);
  const timeOfDay =
    minutes >= 5 * 60 + 30 && minutes < 12 * 60
      ? "Good morning"
      : minutes >= 12 * 60 && minutes < 17 * 60
        ? "Good afternoon"
        : "Good evening";
  const trimmed = displayName.trim();
  const [first = ""] = trimmed === "" || trimmed.includes("@") ? [] : trimmed.split(/\s+/);
  const key = first.toLowerCase().replace(/[^a-z]+/g, "");
  return key === "" || NON_PERSONAL_FIRST_TOKENS.has(key)
    ? `${timeOfDay}.`
    : `${timeOfDay}, ${first}.`;
}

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
  const [list, undelivered, recovery] = await Promise.all([
    readHomeList(session, { linked: request, now }),
    staffReader().then(async (reader) => countUndelivered(reader, now)),
    session.role === "admin"
      ? staffReader().then(async (reader) => countRecovery(reader, now))
      : null,
  ]);

  return (
    <HomeWorkbench
      greeting={homeGreeting(now, session.displayName)}
      date={fullDay(now)}
      lines={list.lines}
      nowMs={now.getTime()}
      closedCapped={list.closedCapped}
      addRequestKey={randomUUID()}
      printedBy={session.displayName === "" ? session.email : session.displayName}
      deliveryFailureCount={undelivered === 0 ? null : undelivered}
      recoveryCount={recovery === 0 ? null : recovery}
      announcements={<PortalReleaseHomeAnnouncement />}
    />
  );
}
