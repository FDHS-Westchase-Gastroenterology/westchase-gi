export const STAFF_ROLES = ["admin", "staff"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export function parseStaffRole(raw: string): StaffRole | null {
  return STAFF_ROLES.find((role) => role === raw) ?? null;
}
