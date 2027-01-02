import type { StaffRole } from "@/platform/session/roles";

export const ROLE_NAMES = {
  staff: "Front desk",
  admin: "Admin",
} as const satisfies Record<StaffRole, string>;

export type ManagementFailureCode =
  | "invalid"
  | "not_found"
  | "conflict"
  | "pending"
  | "unavailable";

export interface ManagementFailure {
  ok: false;
  code: ManagementFailureCode;
  error: string;
}

export type MutationResult = { ok: true } | ManagementFailure;

/** `applied` is false while the account system has yet to give them the role. */
export type RoleResult = { ok: true; applied: boolean } | ManagementFailure;

export type SetupLinkResult = { ok: true; url: string } | ManagementFailure;

/** What became of the last email with a setup link: `queued` until it is handed over. */
export type SetupEmailStatus = "failed" | "queued" | "sent" | "unconfirmed";

/** One row of Settings › Staff access: an active account, or an invite not yet accepted. */
export interface StaffMember {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  /** The role they have, or the one they are being given. */
  readonly role: StaffRole;
  readonly onboardedAt: string | null;
  readonly invitedAt: string | null;
  readonly lastSignInAt: string | null;
  /** A change to the account is still being carried out. */
  readonly changing: boolean;
  /** Set while the person has a setup link to use. */
  readonly setupEmail: SetupEmailStatus | null;
}
