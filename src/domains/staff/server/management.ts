import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { recordAudit } from "@/domains/activity/server/audit";
import type {
  InviteStaffResult,
  ManagementFailure,
  ManagementFailureCode,
  MutationResult,
} from "@/domains/staff/contract/accounts";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";
import { jsonObjectSchema } from "@/platform/json";
import type { Json } from "@/platform/json";
import { assertAdmin } from "@/platform/session/auth";
import type { Actor } from "@/platform/session/auth";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";
import { STAFF_ROLES } from "@/platform/session/roles";
import type { StaffRole } from "@/platform/session/roles";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

const STAFF_BAN_DURATION = "876000h";

const entityIdSchema = z.strictObject({
  id: z.uuid(),
});

const inviteStaffSchema = z.strictObject({
  email: z.string().trim().min(1).max(254).regex(ADDRESS_PATTERN),
  // The invite sheet asks only for an email; the person names themselves when they set up.
  displayName: z.string().trim().min(1).max(120).optional(),
  // Admin-chosen staff role, written only after requireRole("admin") through
  // The server-only service client. Browser clients have no write grant.
  // react-doctor-disable-next-line react-doctor/supabase-client-owned-authz-field
  role: z.enum(STAFF_ROLES),
});

const staffRoleSchema = z.strictObject({
  userId: z.uuid(),
  // Same admin-owned role assignment as inviteStaffSchema; not a client write.
  // react-doctor-disable-next-line react-doctor/supabase-client-owned-authz-field
  role: z.enum(STAFF_ROLES),
});

function failure(code: ManagementFailureCode, error: string): ManagementFailure {
  return { ok: false, code, error };
}

function staffSetupUrl(confirmationUrl: string, tokenHash: string, type: PasswordAuthFlow): string {
  const setupUrl = new URL(confirmationUrl);
  setupUrl.hash = new URLSearchParams({
    token_hash: tokenHash,
    type,
  }).toString();
  return setupUrl.toString();
}

async function sendStaffSetupLink({
  email,
  confirmationUrl,
  tokenHash,
  type,
  userId,
}: Readonly<{
  email: string;
  confirmationUrl: string;
  tokenHash: string;
  type: PasswordAuthFlow;
  userId: string;
}>): Promise<Extract<InviteStaffResult, { ok: true }>> {
  const setupUrl = staffSetupUrl(confirmationUrl, tokenHash, type);
  const tokenDigest = createHash("sha256").update(tokenHash).digest("hex").slice(0, 32);
  const outcome = await sendPortalEmail({
    purpose: "staff_invite",
    to: email,
    subject: "Set up your Westchase GI portal access",
    text: [
      "You have been invited to the Westchase GI staff portal.",
      "Use this one-time link to choose your password:",
      setupUrl,
      "If the link has expired, ask a portal administrator for a new invitation. If you did not expect this invitation, contact the Westchase GI office directly.",
    ].join("\n\n"),
    idempotencyKey: `staff-setup/${type}/${userId}/${tokenDigest}`,
  });

  return outcome.status === "accepted"
    ? { ok: true, delivery: "accepted" }
    : { ok: true, delivery: "failed", fallbackSetupUrl: setupUrl };
}

function normalizeEmail(email: string): string {
  return email.toLowerCase();
}

async function generateSetupToken(
  db: ServiceClient,
  type: PasswordAuthFlow,
  email: string,
  userId: string,
  confirmationUrl: string,
): Promise<string | null> {
  const { data, error } = await db.auth.admin.generateLink({
    type,
    email,
    options: { redirectTo: confirmationUrl },
  });
  const tokenHash = data.properties?.hashed_token ?? null;
  return error !== null || tokenHash === null || data.user.id !== userId ? null : tokenHash;
}

function authErrorCode(error: Readonly<{ code?: string }> | null): string {
  return error?.code ?? "";
}

function emailTaken(code: string): boolean {
  return code === "email_exists" || code === "user_already_exists";
}

function authCreateFailure(code: string): ManagementFailure {
  if (emailTaken(code)) {
    return failure("conflict", "A staff account already uses that email.");
  }
  return failure("unavailable", "The staff account could not be created.");
}

async function operationFailed(operation: () => PromiseLike<{ error: unknown }>): Promise<boolean> {
  try {
    const result = await operation();
    return result.error !== null && result.error !== undefined;
  } catch {
    return true;
  }
}

async function deleteProvisionedUser(db: ServiceClient, userId: string): Promise<boolean> {
  // Ban first so a generated invite cannot be consumed if Auth deletion is
  // Temporarily unavailable. Supabase APIs resolve with `{ error }`, so each
  // Result must be inspected rather than relying on Promise rejection.
  // react-doctor-disable-next-line react-doctor/async-parallel
  const banFailed = await operationFailed(async () =>
    db.auth.admin.updateUserById(userId, {
      ban_duration: STAFF_BAN_DURATION,
    }),
  );
  // react-doctor-disable-next-line react-doctor/server-sequential-independent-await
  const initialProfileDeleteFailed = await operationFailed(() =>
    db.from("staff_profiles").delete().eq("user_id", userId),
  );
  const authDeleteFailed = await operationFailed(async () => db.auth.admin.deleteUser(userId));
  // react-doctor-disable-next-line react-doctor/server-sequential-independent-await
  const finalProfileDeleteFailed = await operationFailed(() =>
    db.from("staff_profiles").delete().eq("user_id", userId),
  );

  const safe = !authDeleteFailed && !finalProfileDeleteFailed;
  if (!safe) {
    // User IDs and boolean outcomes are operational metadata. Never include
    // The invited email, token, setup URL, or raw Supabase error messages.
    console.error("[portal-management] invite rollback incomplete", {
      userId,
      banFailed,
      initialProfileDeleteFailed,
      authDeleteFailed,
      finalProfileDeleteFailed,
    });
  }
  return safe;
}

/** Invite failure path: invalidate the token and finish cleanup before the
 * failure response. Any incomplete cleanup is recorded as a stable event. */
async function rollbackInvite(
  db: ServiceClient,
  userId: string,
  code: ManagementFailureCode,
  message: string,
): Promise<ManagementFailure> {
  await deleteProvisionedUser(db, userId);
  return failure(code, message);
}

export async function inviteAccount(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<InviteStaffResult> {
  assertAdmin(actor);
  const parsed = inviteStaffSchema.safeParse(input);
  if (!parsed.success) {
    return failure("invalid", "Enter a complete email address and choose a role.");
  }

  const email = normalizeEmail(parsed.data.email);
  const confirmationUrl = portalUrl("/admin/auth/confirm");
  if (confirmationUrl === null) {
    return failure("unavailable", "The staff invitation could not be created.");
  }

  const provision = async () =>
    db.auth.admin.createUser({
      email,
      email_confirm: false,
      app_metadata: { role: parsed.data.role },
    });
  let { data: created, error: createError } = await provision();
  if (emailTaken(authErrorCode(createError)) && (await clearCancelledInvite(db, email))) {
    ({ data: created, error: createError } = await provision());
  }
  const user = created.user;
  if (createError || !user) {
    return authCreateFailure(authErrorCode(createError));
  }

  const tokenHash = await generateSetupToken(db, "invite", email, user.id, confirmationUrl);
  if (tokenHash === null) {
    return rollbackInvite(db, user.id, "unavailable", "The staff invitation could not be created.");
  }
  const { data: profile, error: profileError } = await db
    .from("staff_profiles")
    .insert({
      user_id: user.id,
      email,
      display_name: parsed.data.displayName ?? email.slice(0, email.indexOf("@")),
      role: parsed.data.role,
      active: true,
      onboarded_at: null,
    })
    .select("id")
    .single()
    .overrideTypes<Pick<StaffProfileRow, "id">, { merge: false }>();
  if (profileError) {
    return profileError.code === "23505"
      ? rollbackInvite(db, user.id, "conflict", "A staff account already uses that email.")
      : rollbackInvite(db, user.id, "unavailable", "The staff account could not be created.");
  }

  try {
    await recordAudit(
      {
        actorEmail: actor.email,
        action: AUDIT_ACTIONS.STAFF_INVITE,
        entity: "staff_profiles",
        entityId: profile.id,
        detail: { role: parsed.data.role, active: true, onboarded: false },
      },
      db,
    );
  } catch {
    return rollbackInvite(db, user.id, "unavailable", "The staff account could not be created.");
  }

  return sendStaffSetupLink({
    email,
    confirmationUrl,
    tokenHash,
    type: "invite",
    userId: user.id,
  });
}

export async function resendInvite(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<InviteStaffResult> {
  assertAdmin(actor);
  const parsed = entityIdSchema.safeParse(input);
  if (!parsed.success) {
    return failure("invalid", "Choose a valid pending staff invitation.");
  }

  const { data: profile, error: profileError } = await db
    .from("staff_profiles")
    .select("id, user_id, email, role, active, onboarded_at")
    .eq("user_id", parsed.data.id)
    .maybeSingle()
    .overrideTypes<
      Pick<StaffProfileRow, "id" | "user_id" | "email" | "role" | "active" | "onboarded_at">,
      { merge: false }
    >();
  if (profileError) {
    return failure("unavailable", "The staff invitation could not be read.");
  }
  if (profile?.active !== true) {
    return failure("not_found", "Pending staff invitation not found.");
  }
  if (profile.onboarded_at !== null) {
    return failure("invalid", "That staff member has already completed setup.");
  }

  const { data: authData, error: authError } = await db.auth.admin.getUserById(profile.user_id);
  const authUser = authData.user;
  if (authUser === null) {
    return failure("unavailable", "The staff invitation could not be renewed.");
  }
  const authEmail = authUser.email ?? "";
  if (
    authError !== null ||
    authEmail === "" ||
    normalizeEmail(authEmail) !== normalizeEmail(profile.email)
  ) {
    return failure("unavailable", "The staff invitation could not be renewed.");
  }
  const bannedUntil = authUser.banned_until ?? null;
  if (bannedUntil !== null && Date.parse(bannedUntil) > Date.now()) {
    return failure("unavailable", "The staff invitation could not be renewed.");
  }

  // Once an invite OTP has been verified, Supabase considers the email
  // Confirmed. A recovery token is then the supported way to restore the
  // Interrupted password-setup session; the app still treats the active,
  // Not-onboarded profile as an invite and never accepts a role from input.
  const type: PasswordAuthFlow =
    (authUser.email_confirmed_at ?? null) !== null ? "recovery" : "invite";
  const confirmationUrl = portalUrl("/admin/auth/confirm");
  if (confirmationUrl === null) {
    return failure("unavailable", "The staff invitation could not be renewed.");
  }

  const tokenHash = await generateSetupToken(
    db,
    type,
    profile.email,
    profile.user_id,
    confirmationUrl,
  );
  if (tokenHash === null) {
    return failure("unavailable", "The staff invitation could not be renewed.");
  }
  try {
    await recordAudit(
      {
        actorEmail: actor.email,
        action: AUDIT_ACTIONS.STAFF_INVITE,
        entity: "staff_profiles",
        entityId: profile.id,
        detail: {
          role: profile.role,
          active: true,
          onboarded: false,
          resend: true,
          link_type: type,
        },
      },
      db,
    );
  } catch {
    return failure("unavailable", "The staff invitation could not be renewed.");
  }

  return sendStaffSetupLink({
    email: profile.email,
    confirmationUrl,
    tokenHash,
    type,
    userId: profile.user_id,
  });
}

/** Cancelling an invite nobody has accepted removes the account it
 * provisioned, so the link stops working and the address can be invited
 * again. The ban inside the cleanup lands before any deletion. */
async function cancelPendingInvite(
  db: ServiceClient,
  actorEmail: string,
  profile: Readonly<Pick<StaffProfileRow, "id" | "user_id">>,
): Promise<MutationResult> {
  try {
    await recordAudit(
      {
        actorEmail,
        action: AUDIT_ACTIONS.STAFF_DEACTIVATE,
        entity: "staff_profiles",
        entityId: profile.id,
        detail: { from: true, to: false, onboarded: false, invite_cancelled: true },
      },
      db,
    );
  } catch {
    return failure("unavailable", "The invite could not be cancelled.");
  }
  if (!(await deleteProvisionedUser(db, profile.user_id))) {
    return failure("unavailable", "The invite could not be cancelled.");
  }
  return { ok: true };
}

/** An address whose earlier invite was cancelled before the cancel removed
 * accounts still holds an inactive, never-onboarded profile. Clearing it lets
 * the new invite through; anyone who finished setup stays a conflict. */
async function clearCancelledInvite(db: ServiceClient, email: string): Promise<boolean> {
  const { data: stale, error } = await db
    .from("staff_profiles")
    .select("user_id, active, onboarded_at")
    .eq("email", email)
    .maybeSingle()
    .overrideTypes<
      Pick<StaffProfileRow, "user_id" | "active" | "onboarded_at">,
      { merge: false }
    >();
  if (error !== null || stale === null || stale.active || stale.onboarded_at !== null) {
    return false;
  }
  return deleteProvisionedUser(db, stale.user_id);
}

export async function deactivateAccount(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<MutationResult> {
  assertAdmin(actor);
  const parsed = entityIdSchema.safeParse(input);
  if (!parsed.success) {
    return failure("invalid", "Choose a valid staff account.");
  }
  if (parsed.data.id === actor.id) {
    return failure("invalid", "You cannot deactivate your own account.");
  }

  const { data: current, error: readError } = await db
    .from("staff_profiles")
    .select("id, user_id, active, onboarded_at")
    .eq("user_id", parsed.data.id)
    .maybeSingle()
    .overrideTypes<
      Pick<StaffProfileRow, "id" | "user_id" | "active" | "onboarded_at">,
      {
        merge: false;
      }
    >();
  if (readError) {
    return failure("unavailable", "The staff account could not be read.");
  }
  if (!current) {
    return failure("not_found", "Staff account not found.");
  }
  if (!current.active) {
    return { ok: true };
  }
  if (current.onboarded_at === null) {
    return cancelPendingInvite(db, actor.email, current);
  }

  const { error: profileError } = await db
    .from("staff_profiles")
    .update({ active: false })
    .eq("user_id", current.user_id);
  if (profileError) {
    return failure("unavailable", "The staff account could not be deactivated.");
  }

  // In @supabase/supabase-js 2.110.2, auth.admin.signOut requires the
  // Target user's JWT rather than a user id. We do not hold target JWTs.
  // The profile flag is the immediate app-layer lockout; a long-lived Auth
  // Ban is the available admin-API backstop for future sign-ins/refreshes.
  const { error: banError } = await db.auth.admin.updateUserById(current.user_id, {
    ban_duration: STAFF_BAN_DURATION,
  });
  if (banError) {
    await db.from("staff_profiles").update({ active: true }).eq("user_id", current.user_id);
    return failure("unavailable", "The staff account could not be deactivated.");
  }

  try {
    await recordAudit(
      {
        actorEmail: actor.email,
        action: AUDIT_ACTIONS.STAFF_DEACTIVATE,
        entity: "staff_profiles",
        entityId: current.id,
        detail: { from: true, to: false, auth_backstop: "banned" },
      },
      db,
    );
  } catch {
    await Promise.allSettled([
      db.auth.admin.updateUserById(current.user_id, {
        ban_duration: "none",
      }),
      db.from("staff_profiles").update({ active: true }).eq("user_id", current.user_id),
    ]);
    return failure("unavailable", "The staff account could not be deactivated.");
  }

  return { ok: true };
}

export async function changeRole(
  actor: Actor,
  input: Json,
  db: ServiceClient = serviceClient(),
): Promise<MutationResult> {
  assertAdmin(actor);
  const parsed = staffRoleSchema.safeParse(input);
  if (!parsed.success) {
    return failure("invalid", "Choose a valid staff account and role.");
  }
  if (parsed.data.userId === actor.id && parsed.data.role !== "admin") {
    return failure("invalid", "You cannot remove your own admin role.");
  }

  const { data: current, error: readError } = await db
    .from("staff_profiles")
    .select("id, user_id, role")
    .eq("user_id", parsed.data.userId)
    .maybeSingle()
    .overrideTypes<
      Pick<StaffProfileRow, "id" | "user_id" | "role">,
      {
        merge: false;
      }
    >();
  if (readError) {
    return failure("unavailable", "The staff account could not be read.");
  }
  if (!current) {
    return failure("not_found", "Staff account not found.");
  }
  if (current.role === parsed.data.role) {
    return { ok: true };
  }

  const previousRole = current.role;
  const { data: authData, error: authReadError } = await db.auth.admin.getUserById(current.user_id);
  const authUser = authData.user;
  if (authReadError || !authUser) {
    return failure("unavailable", "The staff role could not be changed.");
  }

  const parsedMetadata = jsonObjectSchema.safeParse(authUser.app_metadata);
  const previousMetadata = parsedMetadata.success ? parsedMetadata.data : {};
  const { error: metadataError } = await db.auth.admin.updateUserById(current.user_id, {
    app_metadata: {
      ...previousMetadata,
      role: parsed.data.role,
    },
  });
  if (metadataError) {
    return failure("unavailable", "The staff role could not be changed.");
  }

  const { error: profileError } = await db
    .from("staff_profiles")
    .update({ role: parsed.data.role })
    .eq("user_id", current.user_id);
  if (profileError) {
    await db.auth.admin.updateUserById(current.user_id, {
      app_metadata: previousMetadata,
    });
    return failure("unavailable", "The staff role could not be changed.");
  }

  try {
    await recordAudit(
      {
        actorEmail: actor.email,
        action: AUDIT_ACTIONS.STAFF_ROLE,
        entity: "staff_profiles",
        entityId: current.id,
        detail: { from: previousRole, to: parsed.data.role },
      },
      db,
    );
  } catch {
    await Promise.allSettled([
      db.from("staff_profiles").update({ role: previousRole }).eq("user_id", current.user_id),
      db.auth.admin.updateUserById(current.user_id, {
        app_metadata: previousMetadata,
      }),
    ]);
    return failure("unavailable", "The staff role could not be changed.");
  }

  return { ok: true };
}

/** Row shapes mirrored from supabase/migrations. Narrow queries pass Pick<>
 * so the claimed type never exceeds the columns actually selected. */

interface StaffProfileRow {
  id: string;
  user_id: string;
  email: string;
  display_name: string;
  role: StaffRole;
  active: boolean;
  onboarded_at: string | null;
  created_at: string;
  updated_at: string;
}
