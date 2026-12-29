import {
  activityHref,
  parseActivitySearchParams,
  parsePage,
} from "@/domains/activity/contract/activity-contracts";
import type { ActivityUrlFilters } from "@/domains/activity/contract/activity-contracts";
import { readActivity } from "@/domains/activity/server/activity";
import { readProviderChoices } from "@/domains/scheduling/server/calendar/week-provider";
import { requireRole } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import { initialsOf } from "@/platform/text/names";
import { practiceDate } from "@/platform/time/week-calendar";
import { ActivityLog } from "@/portal/screens/activity/activity-log";
import type { ActivityProvider } from "@/portal/screens/activity/activity-log";
import { NeedsAttention } from "@/portal/screens/activity/recovery/needs-attention";
import { TechnicalRecord } from "@/portal/screens/activity/technical/technical-record";

/* The Activity log (issue #357). Everyone on staff reads the log; the server
   decides which changes each role sees, and front desk never gets the
   Settings filter. Administrators also get what needs attention, the release engagement and the
   Technical record: every stored action, 100 a page, at `?page=`. */

async function readProviders(actor: Actor): Promise<ActivityProvider[]> {
  const choices = await readProviderChoices(actor);
  if (!choices.ok) return [];
  return choices.items.map((provider) => ({
    id: provider.id,
    name: provider.name,
    initials: initialsOf(provider.name),
  }));
}

export default async function AdminAuditPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const session = await requireRole("staff");
  const params = await searchParams;
  const admin = session.role === "admin";
  const parsed = parseActivitySearchParams(params);
  // Front desk has no Settings filter; the server would refuse it anyway.
  const categories = admin
    ? parsed.categories
    : parsed.categories?.filter((category) => category !== "settings");
  const filters: ActivityUrlFilters = {
    ...parsed,
    categories: categories !== undefined && categories.length > 0 ? categories : undefined,
  };
  const now = new Date();
  const [firstPage, providers] = await Promise.all([
    readActivity(session, { filters, cursor: null }),
    readProviders(session),
  ]);

  return (
    <ActivityLog
      key={activityHref(filters)}
      initialFilters={filters}
      initialPage={firstPage}
      role={admin ? "admin" : "staff"}
      now={now.toISOString()}
      today={practiceDate(now)}
      providers={providers}
    >
      {admin ? (
        <>
          <NeedsAttention actor={session} now={now} />
          <TechnicalRecord actor={session} filters={filters} page={parsePage(params.page)} />
        </>
      ) : null}
    </ActivityLog>
  );
}
