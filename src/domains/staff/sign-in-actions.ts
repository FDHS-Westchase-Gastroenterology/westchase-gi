"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";

import { isVercelPreview } from "@/platform/preview/environment";
import { endSession, requireRole } from "@/platform/session/auth";
import { PortalUnavailableError } from "@/platform/session/availability";
import { signInToPreview } from "@/platform/session/preview";
import { endProgress, keepProgress, readProgress } from "@/platform/session/progress";
import type { PasswordProgress } from "@/platform/session/progress";
import { ADDRESS_PATTERN } from "@/platform/text/mailbox";

import { landingHref } from "./contract/tours";
import { requestPasswordReset } from "./server/own-account";
import { openSetupLink } from "./server/setup-links";
import {
  checkFactor,
  checkPassword,
  choosePassword,
  mayAskForReset,
  mayChoosePassword,
} from "./server/sign-in";

/* Each action below answers a form, and leaves for the next screen when it succeeds. `error` is
   the sentence the form shows. The sign-in and link refusals have one code each, so an answer
   never says whether an account exists. */

interface LoginResult {
  readonly ok: false;
  readonly code: "refused" | "throttled" | "unavailable";
  readonly error: string;
}

interface FactorResult {
  readonly ok: false;
  readonly code: "expired" | "refused" | "throttled" | "unavailable" | "wrong_code";
  readonly error: string;
  /** Whether another code can still be tried, or the person has to start again. */
  readonly over: boolean;
}

/** Always the same answer, whether or not the address belongs to an account. */
interface ResetRequestResult {
  readonly ok: true;
  readonly email: string;
  readonly requestKey: number;
}

interface ConfirmAuthResult {
  readonly ok: false;
  readonly code: "invalid_link" | "unavailable";
  readonly error: string;
}

interface SetPasswordResult {
  readonly ok: false;
  readonly code: "invalid_password" | "refused" | "invalid_link" | "incomplete" | "unavailable";
  readonly error: string;
  /** The password did change, though what follows it could not finish. */
  readonly changeCommitted: boolean;
}

const VERIFY_PAGE = "/admin/login/verify";

const GENERIC_LOGIN_ERROR = "Unable to sign in. Check your credentials and try again.";
const TOO_MANY_TRIES = "Too many tries. Wait 15 minutes, then try again.";
const SIGN_IN_UNAVAILABLE = "The portal can’t be reached right now. Wait a moment, then try again.";
const INVALID_AUTH_LINK_ERROR =
  "This link is invalid or expired. Request another reset or ask your portal administrator for a new invitation.";
const SET_PASSWORD_ERROR =
  "We couldn’t use that password. Choose a different password and try again. If the problem continues, ask your portal administrator for help.";
const SET_PASSWORD_UNAVAILABLE =
  "The portal can’t be reached right now. Your password was not changed. Wait a moment, then try again.";
const SET_PASSWORD_UNCONFIRMED =
  "We couldn’t confirm whether your password changed. Try to sign in with the new one. If that doesn’t work, ask for another link.";
const RESET_UNRECORDED =
  "Your password was changed, but the reset could not be fully recorded. Sign in with your new password and tell your portal administrator.";
const SIGN_IN_INCOMPLETE =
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
const PASSWORD_UNAVAILABLE = {
  ok: false,
  code: "unavailable",
  error: SET_PASSWORD_UNAVAILABLE,
  changeCommitted: false,
} as const satisfies SetPasswordResult;

function credential(formData: FormData, name: string, trim = true): string {
  const value = formData.get(name);
  if (value instanceof File || value === null) return "";
  return trim ? value.trim() : value;
}

/** Runs a step, and gives the outage answer when a system it needs is down. */
async function unlessDown<Answer>(run: () => Promise<Answer>): Promise<Answer | null> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof PortalUnavailableError)) {
      console.error("[portal-auth] a sign-in step failed");
    }
    return null;
  }
}

/** The preview signs in to fictional data. Staff sign-ins continue to the authenticator. */
export async function loginAction(
  _previous: Readonly<LoginResult> | null,
  formData: FormData,
): Promise<LoginResult> {
  const email = credential(formData, "email");
  const password = credential(formData, "password", false);

  if (email === "" || email.length > 254 || password === "" || password.length > 1024) {
    return LOGIN_REFUSED;
  }

  if (isVercelPreview()) {
    if (!(await signInToPreview(email, password))) return LOGIN_REFUSED;
    return redirect("/admin");
  }

  const step = await unlessDown(async () => checkPassword(email, password));
  if (step === null) return { ok: false, code: "unavailable", error: SIGN_IN_UNAVAILABLE };
  if (step === "throttled") return { ok: false, code: "throttled", error: TOO_MANY_TRIES };
  if (step === "refused") return LOGIN_REFUSED;
  return redirect(VERIFY_PAGE);
}

const FACTOR_ERRORS = {
  expired: "This sign-in ran out of time. Start again with your email and password.",
  refused: GENERIC_LOGIN_ERROR,
  throttled: TOO_MANY_TRIES,
  unavailable: SIGN_IN_UNAVAILABLE,
  wrong_code:
    "That code didn’t work. Wait for your app to show a new one, then enter it. After five wrong codes, start again.",
} as const satisfies Record<FactorResult["code"], string>;

const factorRefusal = (code: FactorResult["code"]): FactorResult => ({
  ok: false,
  code,
  error: FACTOR_ERRORS[code],
  over: code === "expired" || code === "refused",
});

/** The sole action that starts a real staff session. What it goes on from is the server's own. */
export async function verifyFactorAction(
  _previous: Readonly<FactorResult> | null,
  formData: FormData,
): Promise<FactorResult> {
  const token = credential(formData, "code").replaceAll(/\s/gu, "");
  const outcome = await unlessDown(async () => {
    const progress = await readProgress();
    if (progress?.kind !== "factor") return { kind: "expired" } as const;
    if (!/^\d{6}$/u.test(token)) return { kind: "wrong_code" } as const;
    return checkFactor(progress, token);
  });
  if (outcome === null) return factorRefusal("unavailable");
  if (outcome.kind !== "signed_in") return factorRefusal(outcome.kind);
  return redirect(landingHref(outcome.pendingTour));
}

/** Leaves a sign-in unfinished and goes back to its first step. */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function restartSignInAction(): Promise<void> {
  await endProgress();
  redirect("/admin/login");
}

export async function logoutAction(): Promise<void> {
  await requireRole("staff");
  await endSession();
  redirect("/admin/login");
}

/** Signs an unattended screen out. The page itself then goes to the sign-in screen, so that
 * nothing it held stays behind in the browser. */
export async function endIdleSessionAction(): Promise<void> {
  await requireRole("staff");
  await endSession();
}

/**
 * Always returns the same visible result. Whether the address belongs to an account is looked up
 * only after the answer has gone out, so its timing says nothing either.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function requestPasswordResetAction(
  _previous: Readonly<ResetRequestResult> | null,
  formData: FormData,
): Promise<ResetRequestResult> {
  const typed = credential(formData, "email").toLowerCase();
  const email = typed.length <= 254 && ADDRESS_PATTERN.test(typed) ? typed : "";

  if (email !== "" && (await unlessDown(async () => mayAskForReset(email))) === true) {
    after(async () => requestPasswordReset(email));
  }

  // The address is only an echo of the caller's own valid-looking input. It says nothing about
  // An account, its status, or whether a message was sent.
  return { ok: true, email, requestKey: Date.now() };
}

/** What a link opens, kept on the server for the ten minutes that choosing a password may take. */
async function openLink(
  flow: PasswordProgress["flow"],
  token: string,
): Promise<PasswordProgress | null> {
  if (token.length < 20 || token.length > 2048) return null;
  const opened = await openSetupLink(flow, token);
  if (opened === null || (await mayChoosePassword({ ...opened, flow })) === null) return null;
  const progress: PasswordProgress = { kind: "password", flow, ...opened };
  await keepProgress(progress);
  return progress;
}

/** Public by necessity: the one-time token of an invitation is the credential. */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function confirmAuthLinkAction(
  _previous: Readonly<ConfirmAuthResult> | null,
  formData: FormData,
): Promise<ConfirmAuthResult> {
  const token = credential(formData, "token");
  const opened = await unlessDown(async () => ({ progress: await openLink("invite", token) }));
  if (opened === null) return { ok: false, code: "unavailable", error: SIGN_IN_UNAVAILABLE };
  if (opened.progress === null) return LINK_REFUSED;
  return redirect("/admin/set-password");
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
  return password.length > 1024 ? PASSWORD_REFUSED : null;
}

/** Sets the password of the account whose link was opened, and goes on to the authenticator. */
async function finishPassword(
  progress: PasswordProgress,
  password: string,
): Promise<SetPasswordResult> {
  const outcome = await unlessDown(async () => choosePassword(progress, password));
  if (outcome === null) return PASSWORD_UNAVAILABLE;
  if (outcome === "factor") return redirect(VERIFY_PAGE);
  if (outcome === "invalid_link") return PASSWORD_LINK_REFUSED;
  if (outcome === "refused") return PASSWORD_REFUSED;
  const error = {
    unconfirmed: SET_PASSWORD_UNCONFIRMED,
    unrecorded: RESET_UNRECORDED,
    sign_in: SIGN_IN_INCOMPLETE,
  }[outcome];
  return { ok: false, code: "incomplete", error, changeCommitted: true };
}

/** Its credential is the opened link that the server remembers for this browser. */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function setPasswordAction(
  _previous: Readonly<SetPasswordResult> | null,
  formData: FormData,
): Promise<SetPasswordResult> {
  const password = credential(formData, "password", false);
  const invalid = validateNewPassword(
    password,
    credential(formData, "passwordConfirmation", false),
  );
  if (invalid !== null) return invalid;

  const found = await unlessDown(async () => ({ progress: await readProgress() }));
  if (found === null) return PASSWORD_UNAVAILABLE;
  if (found.progress?.kind !== "password") return PASSWORD_LINK_REFUSED;
  return finishPassword(found.progress, password);
}

/**
 * Recovery's one deliberate submit: it checks the new password before it uses up the link, and
 * goes on from an opened one when the first password was refused.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function recoverPasswordAction(
  _previous: Readonly<SetPasswordResult> | null,
  formData: FormData,
): Promise<SetPasswordResult> {
  const password = credential(formData, "password", false);
  const invalid = validateNewPassword(
    password,
    credential(formData, "passwordConfirmation", false),
  );
  if (invalid !== null) return invalid;

  const token = credential(formData, "token");
  const found = await unlessDown(async () => {
    const opened = await readProgress();
    const progress =
      opened?.kind === "password" && opened.flow === "recovery"
        ? opened
        : await openLink("recovery", token);
    return { progress };
  });
  if (found === null) return PASSWORD_UNAVAILABLE;
  if (found.progress === null) return PASSWORD_LINK_REFUSED;
  return finishPassword(found.progress, password);
}
