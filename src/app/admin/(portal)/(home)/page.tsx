import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { PortalReleaseHomeAnnouncement } from "@/app/admin/(portal)/_shell/releases/portal-release-briefing";
import { countUndelivered } from "@/domains/notifications/server/delivery";
import type { HomeLine } from "@/domains/requests/contract/home-line";
import { lineFor } from "@/domains/requests/server/home-line-for";
import {
  fetchAttentiveOpenRows,
  fetchClosedRows,
  fetchWorkedRow,
} from "@/domains/requests/server/queue";
import type { QueueRow, WorkedQueueRow } from "@/domains/requests/server/queue";
import { fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import { staffGreeting } from "@/lib/portal/help/staff-language";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";

import { HomeWorkbench } from "./_dashboard/home-workbench";

/* Home is the practice's call list, reshaped per the redesign brief: the
   header it always had, then a filter bar and one flat, attention-ordered
   list. The server assembles every display string against a single clock so
   SSR and hydration agree; the client only filters what is already here. */

const PRACTICE_TZ = "America/New_York";

const NY_CLOCK = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: PRACTICE_TZ,
});

const NY_DATE = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: PRACTICE_TZ,
});

const MORNING_START = 5 * 60 + 30;

/* The closed tail rides along so `status: Closed` is a real slice, windowed
   because home is a working surface, not the archive. */
const CLOSED_WINDOW = 60;

// Practice-local clock: the front desk reads this in Tampa.
function greetingFor(minutes: number): string {
  if (minutes >= MORNING_START && minutes < 12 * 60) return "Good morning";
  if (minutes >= 12 * 60 && minutes < 17 * 60) return "Good afternoon";
  return "Good evening";
}

function closedAsWorked(row: Readonly<QueueRow>): WorkedQueueRow {
  return { ...row, bucket: "closed", lastActivityAt: null, lastActivityBy: null };
}

/* An address naming a request Home did not load, a closed one past the window that an
   Activity row or an older link points at, still opens its record: that one request is read
   and rides along. Null when it is already here, does not exist, or the read fails. */
async function linkedRequest(
  db: SupabaseClient,
  param: string | readonly string[] | undefined,
  loaded: readonly Readonly<QueueRow>[],
  now: Date,
): Promise<WorkedQueueRow | null> {
  const id = z.uuid().safeParse(param);
  if (!id.success || loaded.some((row) => row.id === id.data)) return null;
  try {
    const row = await fetchWorkedRow(db, id.data, now);
    if (row === null) return null;
    return row.status === "closed" ? closedAsWorked(row) : row;
  } catch {
    return null;
  }
}

export default async function AdminHomePage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ request?: string | string[] }>;
}>) {
  const session = await requireRole("staff");
  const now = new Date();
  const [hour, minute] = NY_CLOCK.format(now).split(":").map(Number);
  const minutes = hour * 60 + minute;

  const db = serviceClient();

  /* A failed read is never an empty day. The open-set read settles
     independently of the counts, so one unavailable number suppresses
     itself instead of blanking the work. */
  const [openRead, closedRead, staffRead, outboxRead] = await Promise.allSettled([
    fetchAttentiveOpenRows(db, { actorId: session.id, now }),
    fetchClosedRows(db, { from: 0, limit: CLOSED_WINDOW }),
    fetchStaffNameMap(db),
    countUndelivered(now),
  ]);

  const nameMap: ReadonlyMap<string, string> =
    staffRead.status === "fulfilled" ? staffRead.value : new Map<string, string>();

  /* Open rows are the page; the closed window rides behind them. A failed
     closed read narrows the list rather than blanking it. */
  const closedRows = closedRead.status === "fulfilled" ? closedRead.value : [];
  const linked = await linkedRequest(
    db,
    (await searchParams).request,
    [...(openRead.status === "fulfilled" ? openRead.value : []), ...closedRows],
    now,
  );
  const lines: HomeLine[] | null =
    openRead.status === "fulfilled"
      ? [
          ...openRead.value.map((row) => lineFor(row, now, nameMap)),
          ...closedRows.map((row) => lineFor(closedAsWorked(row), now, nameMap)),
          ...(linked === null ? [] : [lineFor(linked, now, nameMap)]),
        ]
      : null;

  const undelivered = outboxRead.status === "fulfilled" ? outboxRead.value : null;

  return (
    <HomeWorkbench
      greeting={staffGreeting(greetingFor(minutes), session.displayName)}
      date={NY_DATE.format(now)}
      lines={lines}
      nowMs={now.getTime()}
      closedCapped={closedRows.length === CLOSED_WINDOW}
      addRequestKey={randomUUID()}
      printedBy={session.displayName === "" ? session.email : session.displayName}
      deliveryFailureCount={undelivered === 0 ? null : undelivered}
      announcements={<PortalReleaseHomeAnnouncement />}
    />
  );
}
