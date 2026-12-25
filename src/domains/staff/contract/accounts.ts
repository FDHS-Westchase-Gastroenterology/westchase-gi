import type { StaffRole } from "@/platform/session/roles";

export const ROLE_NAMES = {
  staff: "Front desk",
  admin: "Admin",
} as const satisfies Record<StaffRole, string>;

export type ManagementFailureCode = "invalid" | "not_found" | "conflict" | "unavailable";

export interface ManagementFailure {
  ok: false;
  code: ManagementFailureCode;
  error: string;
}

export type MutationResult = { ok: true } | ManagementFailure;

export type InviteStaffResult =
  | { ok: true; delivery: "accepted" }
  | { ok: true; delivery: "failed"; fallbackSetupUrl: string }
  | ManagementFailure;

/** One row of Settings › Staff access: an active account, or an invite not yet accepted. */
export interface StaffMember {
  readonly user_id: string;
  readonly email: string;
  readonly display_name: string;
  readonly role: StaffRole;
  readonly onboarded_at: string | null;
  readonly created_at: string;
  readonly lastSignInAt: string | null;
}
