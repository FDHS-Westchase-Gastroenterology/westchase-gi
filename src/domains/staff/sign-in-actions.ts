"use server";

import { timingSafeEqual } from "node:crypto";

import { redirect } from "next/navigation";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { recordAudit } from "@/domains/activity/server/audit";
import { portalUrl } from "@/platform/http/portal-url";
import {
  clearPasswordAuthFlow,
  establishPasswordAuthFlow,
  getSessionUser,
  getVerifiedStaffAuthState,
  readPasswordAuthFlow,
  requireRole,
  resolveStaffAuthState,
} from "@/platform/session/auth";
import type { PortalSessionUser, PortalStaffAuthState } from "@/platform/session/auth";
import { nullWhenUnavailable, PortalUnavailableError } from "@/platform/session/availability";
import { devSignInEnabled } from "@/platform/session/dev-sign-in";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";
import { serverClient } from "@/platform/session/server-client";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { landingHref } from "./contract/tours";
import { completeOnboarding, recordPasswordReset } from "./server/password-setup";

/* Each action below answers a form, and leaves for the portal when it succeeds. `error` is the
   sentence the form shows. The sign-in and link refusals have one code each, so an answer never
   says whether an account exists. */

export interface LoginResult {
  readonly ok: false;
  readonly code: "refused";
  readonly error: string;
}

/** Always the same answer, whether or not the address belongs to an account. */
export interface ResetRequestResult {
  readonly ok: true;
  readonly email: string;
  readonly requestKey: number;
}

export interface ConfirmAuthResult {
  readonly ok: false;
  readonly code: "invalid_link" | "unavailable";
  readonly error: string;
}

export interface SetPasswordResult {
  readonly ok: false;
  readonly code: "invalid_password" | "refused" | "invalid_link" | "incomplete" | "unavailable";
  readonly error: string;
  /** The password did change, though what follows it could not finish. */
  readonly changeCommitted: boolean;
}

const GENERIC_LOGIN_ERROR = "Unable to sign in. Check your credentials and try again.";
const INVALID_AUTH_LINK_ERROR =
  "This link is invalid or expired. Request another reset or ask your portal administrator for a new invitation.";
const SET_PASSWORD_ERROR =
  "We couldn’t use that password. Choose a different password and try again. If the problem continues, ask your portal administrator for help.";
const SET_PASSWORD_UNAVAILABLE =
  "The portal can’t be reached right now. Your password was not changed. Wait a moment, then try again.";
const AUTH_LINK_UNAVAILABLE =
  "The portal can’t be reached right now. Wait a moment, then try again.";
const INVITE_PASSWORD_UPDATED_INCOMPLETE =
  "Your password was changed, but account setup could not finish. Ask your portal administrator for a new invitation.";
const RECOVERY_PASSWORD_UPDATED_INCOMPLETE =
  "Your password was changed, but the reset could not be fully recorded. Sign in with your new password and tell your portal administrator.";
const RECOVERY_SIGN_IN_INCOMPLETE =
  "Your password was changed, but we couldn’t sign you in automatically. Sign in with your new password or ask your portal administrator for help.";

const LOGIN_REFUSED = {
  ok: false,
  code: "refused",
  error: GENERIC_LOGIN_ERROR,
} as const satisfies LoginResult;
const LINK_REFUSED = {
  ok: false,
  code: "invalid_link",
  error: INVALID_AUTH_LINK_ERROR,
} as const satisfies ConfirmAuthResult;
const PASSWORD_LINK_REFUSED = {
  ...LINK_REFUSED,
  changeCommitted: false,
} as const satisfies SetPasswordResult;
const PASSWORD_REFUSED = {
  ok: false,
  code: "refused",
  error: SET_PASSWORD_ERROR,
  changeCommitted: false,
} as const satisfies SetPasswordResult;

function safeCredentialMatch(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

function previewLoginCredentials(
  submittedEmail: string,
  submittedPassword: string,
): { email: string; password: string } | null {
  if (!devSignInEnabled()) return null;

  const username = process.env.PORTAL_PREVIEW_USERNAME?.trim();
  const password = process.env.PORTAL_PREVIEW_PASSWORD;
  const email = process.env.PORTAL_SEED_ADMIN_EMAIL?.trim();
  const seedPassword = process.env.PORTAL_SEED_ADMIN_PASSWORD;
  if (
    username === undefined ||
    username === "" ||
    password === undefined ||
    password === "" ||
    email === undefined ||
    email === "" ||
    seedPassword === undefined ||
    seedPassword === ""
  ) {
    return null;
  }

  const usernameMatches = safeCredentialMatch(submittedEmail, username);
  const passwordMatches = safeCredentialMatch(submittedPassword, password);
  return usernameMatches && passwordMatches ? { email, password: seedPassword } : null;
}

function credential(formData: FormData, name: string, trim = true): string {
  const value = formData.get(name);
  if (value instanceof File || value === null) return "";
  return trim ? value.trim() : value;
}

async function passwordUpdatedIncomplete(
  flow: PasswordAuthFlow,
  automaticSignInFailed = false,
): Promise<SetPasswordResult> {
  try {
    await clearPasswordAuthFlow();
  } catch {
    // Best-effort cleanup; the response still states the committed outcome.
  }
  try {
    const supabase = await serverClient();
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Best-effort session cleanup after the Auth password already changed.
  }

  return {
    ok: false,
    code: "incomplete",
    error:
      flow === "invite"
        ? INVITE_PASSWORD_UPDATED_INCOMPLETE
        : automaticSignInFailed
          ? RECOVERY_SIGN_IN_INCOMPLETE
          : RECOVERY_PASSWORD_UPDATED_INCOMPLETE,
    changeCommitted: true,
  };
}

function validateNewPassword(password: string, confirmation: string): SetPasswordResult | null {
  if (password.length < 12) {
    return {
      ok: false,
      code: "invalid_password",
      error: "Use at least 12 characters for your new password.",
      changeCommitted: false,
    };
  }
  if (password !== confirmation) {
    return {
      ok: false,
      code: "invalid_password",
      error: "The passwords do not match.",
      changeCommitted: false,
    };
  }
  if (password.length > 1024) return PASSWORD_REFUSED;
  return null;
}

async function completePasswordChange(
  supabase: Readonly<Awaited<ReturnType<typeof serverClient>>>,
  staff: Readonly<PortalStaffAuthState>,
  flow: PasswordAuthFlow,
  password: string,
): Promise<SetPasswordResult | null> {
  let passwordUpdated = false;
  let recoveryRecorded = false;
  try {
    const updated = await supabase.auth.updateUser({ password });
    if (updated.data.user === null) {
      return PASSWORD_REFUSED;
    }
    passwordUpdated = true;

    const currentStaff = await resolveStaffAuthState(updated.data.user);
    if (currentStaff?.active !== true) {
      return await passwordUpdatedIncomplete(flow);
    }

    if (flow === "invite") {
      if (currentStaff.onboardedAt !== null && currentStaff.onboardedAt !== "") {
        return await passwordUpdatedIncomplete(flow);
      }

      if (!(await completeOnboarding(currentStaff.id))) {
        return await passwordUpdatedIncomplete(flow);
      }
    } else {
      if (currentStaff.onboardedAt === null || currentStaff.onboardedAt === "") {
        return await passwordUpdatedIncomplete(flow);
      }

      if (!(await recordPasswordReset(currentStaff.id))) {
        return await passwordUpdatedIncomplete(flow);
      }
      recoveryRecorded = true;
    }

    await clearPasswordAuthFlow();

    if (flow === "recovery") {
      await supabase.auth.signOut({ scope: "local" });
      const signedIn = await supabase.auth.signInWithPassword({
        email: staff.email,
        password,
      });
      if (signedIn.data.user === null) {
        return await passwordUpdatedIncomplete(flow, true);
      }

      // A new Auth session is not enough on its own. Re-read the
      // Authoritative profile before allowing the portal redirect.
      const freshStaff = await resolveStaffAuthState(signedIn.data.user);
      if (
        freshStaff === null ||
        !freshStaff.active ||
        freshStaff.onboardedAt === null ||
        freshStaff.onboardedAt === ""
      ) {
        return await passwordUpdatedIncomplete(flow, true);
      }
    }
  } catch {
    return passwordUpdated ? passwordUpdatedIncomplete(flow, recoveryRecorded) : PASSWORD_REFUSED;
  }

  // Setting a password signs the account in, so the Activity log records the sign-in.
  await recordSignIn(staff);
  return null;
}

/** The Activity log's sign-in row. Written only after a sign-in succeeds; a failed write is
    logged without the address and never fails the sign-in. */
async function recordSignIn(
  user: Readonly<Pick<PortalSessionUser, "id" | "email">>,
): Promise<void> {
  try {
    await recordAudit({
      actorEmail: user.email,
      action: AUDIT_ACTIONS.AUTH_SIGN_IN,
      entity: "staff",
      entityId: user.id,
    });
  } catch {
    console.error("[portal-auth] sign-in audit write failed");
  }
}

/**
 * Public by necessity: this is the sole action that establishes a portal
 * session. Every action available after sign-in must call requireRole().
 */
export async function loginAction(
  _previous: Readonly<LoginResult> | null,
  formData: FormData,
): Promise<LoginResult> {
  const email = credential(formData, "email");
  const password = credential(formData, "password", false);

  if (email === "" || email.length > 254 || password === "" || password.length > 1024) {
    return LOGIN_REFUSED;
  }

  let landing = "/admin";
  try {
    const previewCredentials = previewLoginCredentials(email, password);
    const supabase = await serverClient();
    const { error } = await supabase.auth.signInWithPassword({
      email: previewCredentials?.email ?? email,
      password: previewCredentials?.password ?? password,
    });

    if (error !== null) return LOGIN_REFUSED;

    // A valid Auth account is not enough: staff_profiles is authoritative. When it cannot be
    // Read, the new session is dropped too.
    const sessionUser = await getSessionUser().catch(nullWhenUnavailable);
    if (sessionUser === null) {
      await supabase.auth.signOut({ scope: "local" });
      return LOGIN_REFUSED;
    }
    await recordSignIn(sessionUser);
    landing = landingHref(sessionUser.pendingTour);
  } catch {
    return LOGIN_REFUSED;
  }

  return redirect(landing);
}

export async function logoutAction(): Promise<void> {
  await requireRole("staff");

  const supabase = await serverClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/admin/login");
}

/**
 * Always returns the same visible result. Supabase Auth owns the recovery
 * email/rate-limit boundary; database authorization is rechecked only after
 * the bearer token is verified.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function requestPasswordResetAction(
  _previous: Readonly<ResetRequestResult> | null,
  formData: FormData,
): Promise<ResetRequestResult> {
  const email = credential(formData, "email").toLowerCase();
  const redirectTo = portalUrl("/admin/auth/confirm");

  if (redirectTo !== null && email.length <= 254 && ADDRESS_PATTERN.test(email)) {
    try {
      const supabase = await serverClient();
      await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    } catch {
      // Provider state must not create an account-enumeration oracle.
    }
  }

  return {
    ok: true,
    // This is only an echo of the caller's own valid-looking input. It says
    // Nothing about account existence, staff status, or provider delivery.
    email: email.length <= 254 && ADDRESS_PATTERN.test(email) ? email : "",
    requestKey: Date.now(),
  };
}

/**
 * Public session-establishment boundary: the one-time token is the credential,
 * and active staff/onboarding state is checked before a flow cookie is issued.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function confirmAuthLinkAction(
  _previous: Readonly<ConfirmAuthResult> | null,
  formData: FormData,
): Promise<ConfirmAuthResult> {
  const tokenHash = credential(formData, "tokenHash");
  const type = credential(formData, "type");
  if (
    tokenHash.length < 20 ||
    tokenHash.length > 2048 ||
    (type !== "invite" && type !== "recovery")
  ) {
    return LINK_REFUSED;
  }

  try {
    const supabase = await serverClient();
    await clearPasswordAuthFlow();
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });

    if (error !== null || data.user === null) {
      await supabase.auth.signOut({ scope: "local" });
      return LINK_REFUSED;
    }

    const staff = await resolveStaffAuthState(data.user);
    if (
      staff === null ||
      !staff.active ||
      (type === "invite" && staff.onboardedAt !== null && staff.onboardedAt !== "")
    ) {
      await supabase.auth.signOut({ scope: "local" });
      return LINK_REFUSED;
    }

    // A recovery token can rescue a consumed-but-unfinished invitation.
    // The database onboarding state, never the token type, decides purpose.
    const flow = staff.onboardedAt !== null && staff.onboardedAt !== "" ? "recovery" : "invite";
    await establishPasswordAuthFlow(flow, staff.id);
  } catch (error) {
    if (error instanceof PortalUnavailableError) {
      return { ok: false, code: "unavailable", error: AUTH_LINK_UNAVAILABLE };
    }
    try {
      const supabase = await serverClient();
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Best-effort cleanup; the visible outcome remains intentionally generic.
    }
    try {
      await clearPasswordAuthFlow();
    } catch {
      // Best-effort cleanup when cookie storage is unavailable.
    }
    return LINK_REFUSED;
  }

  return redirect("/admin/set-password");
}

// Mutation requires both an authenticated active staff identity and the
// Recent, signed, user-bound invite/recovery flow cookie established above.
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function setPasswordAction(
  _previous: Readonly<SetPasswordResult> | null,
  formData: FormData,
): Promise<SetPasswordResult> {
  const password = credential(formData, "password", false);
  const confirmation = credential(formData, "passwordConfirmation", false);
  const validationError = validateNewPassword(password, confirmation);
  if (validationError !== null) return validationError;

  let staff: PortalStaffAuthState | null;
  try {
    staff = await getVerifiedStaffAuthState();
  } catch (error) {
    if (!(error instanceof PortalUnavailableError)) throw error;
    return {
      ok: false,
      code: "unavailable",
      error: SET_PASSWORD_UNAVAILABLE,
      changeCommitted: false,
    };
  }
  const supabase = await serverClient();
  const flow = staff !== null ? await readPasswordAuthFlow(staff.id) : null;
  const expectedFlow =
    staff !== null && staff.onboardedAt !== null && staff.onboardedAt !== ""
      ? "recovery"
      : "invite";

  if (staff === null || !staff.active || flow === null || flow !== expectedFlow) {
    await clearPasswordAuthFlow();
    await supabase.auth.signOut({ scope: "local" });
    return PASSWORD_LINK_REFUSED;
  }

  const completionError = await completePasswordChange(supabase, staff, flow, password);
  if (completionError !== null) return completionError;
  return redirect(landingHref(staff.pendingTour));
}

/**
 * Recovery's one deliberate submit: validate before consuming the bearer,
 * verify it (or reuse the bounded signed retry flow), reauthorize from the
 * staff profile, update and audit the password, then establish a fresh
 * password session before entering the portal.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function recoverPasswordAction(
  _previous: Readonly<SetPasswordResult> | null,
  formData: FormData,
): Promise<SetPasswordResult> {
  const password = credential(formData, "password", false);
  const confirmation = credential(formData, "passwordConfirmation", false);
  const validationError = validateNewPassword(password, confirmation);
  if (validationError !== null) return validationError;

  const tokenHash = credential(formData, "tokenHash");
  const supabase = await serverClient();
  let staff: PortalStaffAuthState | null = null;
  let flow: PasswordAuthFlow | null = null;

  try {
    const {
      data: { user: sessionUser },
    } = await supabase.auth.getUser();
    if (sessionUser !== null) {
      const candidate = await resolveStaffAuthState(sessionUser);
      const candidateFlow = candidate !== null ? await readPasswordAuthFlow(candidate.id) : null;
      if (
        candidate?.active === true &&
        candidate.onboardedAt !== null &&
        candidate.onboardedAt !== "" &&
        candidateFlow === "recovery"
      ) {
        staff = candidate;
        flow = "recovery";
      }
    }

    if (staff === null || flow === null) {
      if (tokenHash.length < 20 || tokenHash.length > 2048) {
        return PASSWORD_LINK_REFUSED;
      }

      await clearPasswordAuthFlow();
      await supabase.auth.signOut({ scope: "local" });
      const verified = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: "recovery",
      });
      if (verified.error !== null || verified.data.user === null) {
        await supabase.auth.signOut({ scope: "local" });
        return PASSWORD_LINK_REFUSED;
      }

      const verifiedStaff = await resolveStaffAuthState(verified.data.user);
      if (
        verifiedStaff === null ||
        !verifiedStaff.active ||
        verifiedStaff.onboardedAt === null ||
        verifiedStaff.onboardedAt === ""
      ) {
        await supabase.auth.signOut({ scope: "local" });
        return PASSWORD_LINK_REFUSED;
      }

      await establishPasswordAuthFlow("recovery", verifiedStaff.id);
      staff = verifiedStaff;
      flow = "recovery";
    }
  } catch (error) {
    if (error instanceof PortalUnavailableError) {
      return {
        ok: false,
        code: "unavailable",
        error: SET_PASSWORD_UNAVAILABLE,
        changeCommitted: false,
      };
    }
    try {
      await clearPasswordAuthFlow();
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Best-effort cleanup; the visible failure remains generic.
    }
    return PASSWORD_LINK_REFUSED;
  }

  const completionError = await completePasswordChange(supabase, staff, flow, password);
  if (completionError !== null) return completionError;
  return redirect(landingHref(staff.pendingTour));
}
