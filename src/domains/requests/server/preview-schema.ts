import "server-only";

import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";

/**
 * Whether the connected database has the branch-only workflow columns. A Preview bound to an
 * older database cannot select them. Rejects when the database cannot be reached.
 */
export async function hasWorkflowColumns(db: ServiceClient = serviceClient()): Promise<boolean> {
  const [requests, transitions] = await Promise.all([
    db.from("requests").select("id,appointment_at").limit(1),
    db.from("request_transitions").select("id,call_again_at,appointment_at").limit(1),
  ]);
  return requests.error === null && transitions.error === null;
}
