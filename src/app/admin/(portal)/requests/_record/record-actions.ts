"use server";

import { requestIdSchema } from "@/lib/portal/requests/record/contracts";
import type { FullRecord } from "@/lib/portal/requests/record/contracts";
import { fetchFullRecord } from "@/lib/portal/requests/record/reads";
import { serviceClient } from "@/platform/database/service-client";
import { requireRole } from "@/platform/session/auth";

export async function readFullRecord(requestId: string): Promise<FullRecord | null> {
  const id = requestIdSchema.parse(requestId);
  await requireRole("staff", { unauthenticated: "throw" });
  return fetchFullRecord(serviceClient(), id);
}
