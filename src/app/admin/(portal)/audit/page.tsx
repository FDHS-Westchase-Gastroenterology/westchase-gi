import type { SupabaseClient } from "@supabase/supabase-js";

import {
  activityHref,
  parseActivitySearchParams,
} from "@/domains/activity/contract/activity-contracts";
import type {
  ActivityPage,
  ActivityUrlFilters,
} from "@/domains/activity/contract/activity-contracts";
import { readActivity } from "@/domains/activity/server/activity";
import { parsePage } from "@/domains/requests/contract/request-query";
import { executeSchedulingOperation } from "@/domains/scheduling/server/service";
import { database } from "@/platform/database/database";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";
import { initialsOf } from "@/platform/text/names";
import { practiceDate } from "@/platform/time/week-calendar";

import { ActivityLog } from "./_activity/activity-log";
import type { ActivityProvider } from "./_activity/activity-log";
import { TechnicalRecord } from "./_technical/technical-record";

/* The Activity log (issue #357). Everyone on staff reads the log; the server
   decides which changes each role sees, and front desk never gets the
   Settings filter. Administrators also get the release engagement and the
   Technical record: the stored audit rows, 100 a page, at `?page=`. */

async function readFirstPage(
  actorId: string,
  filters: Readonly<ActivityUrlFilters>,
): Promise<ActivityPage> {
  try {
    return await readActivity(database(), actorId, filters, null);
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

async function readProviders(db: SupabaseClient, actorId: string): Promise<ActivityProvider[]> {
  try {
    const catalog = await executeSchedulingOperation(db, actorId, {
      action: "catalog",
      entity: "provider",
      query: "",
      active: true,
      limit: 100,
      after: null,
    });
    if (
      !catalog.ok ||
      !("entity" in catalog) ||
      catalog.entity !== "provider" ||
      !("items" in catalog)
    ) {
      return [];
    }
    return catalog.items.map((provider) => ({
      id: provider.id,
      name: provider.name,
      initials: initialsOf(provider.name),
    }));
  } catch {
    return [];
  }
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
  // Front desk has no Settings filter; the database would refuse it anyway.
  const categories = admin
    ? parsed.categories
    : parsed.categories?.filter((category) => category !== "settings");
  const filters: ActivityUrlFilters = {
    ...parsed,
    categories: categories !== undefined && categories.length > 0 ? categories : undefined,
  };
  const now = new Date();
  const db = serviceClient();
  const [firstPage, providers] = await Promise.all([
    readFirstPage(session.id, filters),
    readProviders(db, session.id),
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
      {admin ? <TechnicalRecord filters={filters} page={parsePage(params.page)} /> : null}
    </ActivityLog>
  );
}
