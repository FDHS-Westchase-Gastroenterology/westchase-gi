import "server-only";

import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";

import { deliveryTroubleFilter } from "./intake-notification";

const DAY_MS = 86_400_000;

/**
 * How many new-request emails from the last day have not gone out, or null when that cannot be
 * read. A count nobody could read is never zero.
 */
export async function countUndelivered(now: Date, db?: ServiceClient): Promise<number | null> {
  try {
    const { count, error } = await (db ?? serviceClient())
      .from("notification_outbox")
      .select("id", { count: "exact", head: true })
      .or(deliveryTroubleFilter(now))
      .gte("updated_at", new Date(now.getTime() - DAY_MS).toISOString());
    return error === null ? (count ?? 0) : null;
  } catch {
    return null;
  }
}
