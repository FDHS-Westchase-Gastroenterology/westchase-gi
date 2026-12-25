import "server-only";

import { z } from "zod";

import type { StaffMember } from "@/domains/staff/contract/accounts";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { STAFF_ROLES } from "@/platform/session/roles";

import { fetchLastSignInMap } from "./staff-identity";

const staffRowSchema = z.object({
  user_id: z.string(),
  email: z.string(),
  display_name: z.string(),
  role: z.enum(STAFF_ROLES),
  onboarded_at: z.string().nullable(),
  created_at: z.string(),
}) satisfies z.ZodType<Omit<StaffMember, "lastSignInAt">>;

export interface StaffList {
  /** People who have signed in first, by name, then pending invites, oldest first. */
  readonly staff: StaffMember[];
  /** Auth could not say when people last signed in, which is not the same as never. */
  readonly signInReadFailed: boolean;
}

/** Every active account and pending invite. Throws when they cannot be read. */
export async function readStaffList(db: ServiceClient = serviceClient()): Promise<StaffList> {
  const { data, error } = await db
    .from("staff_profiles")
    .select("user_id, email, display_name, role, onboarded_at, created_at")
    .eq("active", true)
    .order("display_name", { ascending: true });
  if (error !== null) {
    throw new Error(`Staff read failed: ${error.code}`);
  }
  const rows = z.array(staffRowSchema).safeParse(data);
  if (!rows.success) {
    throw new Error("Staff read failed: invalid");
  }
  const { map: lastSignInById, readFailed } = await fetchLastSignInMap(
    rows.data.map((row) => row.user_id),
    db,
  );
  const staff = rows.data
    .map((row) => ({ ...row, lastSignInAt: lastSignInById.get(row.user_id) ?? null }))
    .toSorted(
      (a, b) =>
        Number(a.onboarded_at === null) - Number(b.onboarded_at === null) ||
        (a.onboarded_at === null ? a.created_at.localeCompare(b.created_at) : 0),
    );
  return { staff, signInReadFailed: readFailed };
}
