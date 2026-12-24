"use server";

import { requireRole } from "@/lib/portal/auth/auth";
import { serviceClient } from "@/lib/portal/infrastructure/server";
import { requestIdSchema } from "@/lib/portal/requests/record/contracts";
import type { FullRecord } from "@/lib/portal/requests/record/contracts";
import { fetchFullRecord } from "@/lib/portal/requests/record/reads";

export async function readFullRecord(requestId: string): Promise<FullRecord | null> {
  const id = requestIdSchema.parse(requestId);
  await requireRole("staff", { unauthenticated: "throw" });
  return fetchFullRecord(serviceClient(), id);
}
