import "server-only";

import { headers } from "next/headers";

import { beginSession, mayUsePortal, pendingTourFor } from "@/platform/session/auth";
import { PortalUnavailableError } from "@/platform/session/availability";
import {
  exchangeCode,
  newVerifier,
  proveFactor,
  revokeSignIn,
  setPassword,
  startSignIn,
} from "@/platform/session/identity-provider";
import type { SignInStep } from "@/platform/session/identity-provider";
import type { Member } from "@/platform/session/member";
import { expectedPasswordFlow } from "@/platform/session/password-flow";
import { endProgress, keepProgress } from "@/platform/session/progress";
import type { FactorProgress, PasswordProgress } from "@/platform/session/progress";
import type { StaffTour } from "@/platform/session/tours";
import { claimRateLimit, rateLimitClient } from "@/platform/store/rate-limits";
import type { RateLimit } from "@/platform/store/rate-limits";

import {
  completeOnboarding,
  readAccount,
  readTours,
  recordPasswordReset,
  recordSignIn,
} from "./own-account";
import { dropGrant } from "./setup-links";

/* Signing in, step by step. A person has a portal session only after Medplum accepted their
   password and a code from their authenticator, and their access record says they may come in.
   Every way of not getting there gives the same answer, except an outage, which says so. */

const SIGN_IN_LIMITS = {
  account: { domain: "wgi:sign-in-rate-limit:account:v1\0", limit: 10, windowSeconds: 900 },
  source: { domain: "wgi:sign-in-rate-limit:client:v1\0", limit: 30, windowSeconds: 900 },
} as const satisfies Record<string, RateLimit>;
const RESET_LIMITS = {
  account: { domain: "wgi:password-reset-rate-limit:account:v1\0", limit: 5, windowSeconds: 3600 },
  source: { domain: "wgi:password-reset-rate-limit:client:v1\0", limit: 20, windowSeconds: 3600 },
} as const satisfies Record<string, RateLimit>;

/** Counts a try against the account it names and the address it came from. */
async function claimTry(
  limits: Readonly<Record<"account" | "source", RateLimit>>,
  email: string,
): Promise<boolean> {
  const from = rateLimitClient(await headers());
  const [account, source] = await Promise.all([
    claimRateLimit(limits.account, email.toLowerCase()),
    claimRateLimit(limits.source, from),
  ]);
  // A try that can't be counted is not let through.
  if (account === null || source === null) throw new PortalUnavailableError();
  return account && source;
}

export const mayAskForReset = async (email: string) => claimTry(RESET_LIMITS, email);

export type PasswordStep = "factor" | "refused" | "throttled";

/** Files what the password led to. Nobody goes on without a second factor. */
async function toFactor(step: SignInStep, verifier: string): Promise<PasswordStep> {
  if (step.kind === "throttled" || step.kind === "refused") return step.kind;
  if (step.kind === "granted") {
    console.error("[portal-auth] the account system asked for no second factor");
    return "refused";
  }
  await keepProgress({
    kind: "factor",
    login: step.login,
    verifier,
    setup: step.kind === "enroll" ? { uri: step.setupUri, image: step.setupImage } : null,
  });
  return "factor";
}

async function trySignIn(email: string, password: string): Promise<PasswordStep> {
  const { verifier, challenge } = newVerifier();
  return toFactor(await startSignIn({ email, password }, challenge), verifier);
}

/** The first step: an email and a password. */
export async function checkPassword(email: string, password: string): Promise<PasswordStep> {
  if (!(await claimTry(SIGN_IN_LIMITS, email))) return "throttled";
  return trySignIn(email, password);
}

export type FactorOutcome =
  | { readonly kind: "expired" | "refused" | "throttled" | "wrong_code" }
  | { readonly kind: "signed_in"; readonly pendingTour: StaffTour | null };

/** The second step: the authenticator's code. A person who finished setup with it is onboarded. */
export async function checkFactor(progress: FactorProgress, token: string): Promise<FactorOutcome> {
  const step = await proveFactor(progress.login, token);
  if (step.kind === "throttled") return { kind: "throttled" };
  if (step.kind !== "granted") return { kind: "wrong_code" };

  const tokens = await exchangeCode(step.code, progress.verifier);
  await endProgress();
  if (tokens === null) return { kind: "expired" };
  const member = await admitted(tokens.memberId);
  if (member === null) {
    await revokeSignIn(tokens.accessToken);
    return { kind: "refused" };
  }
  await beginSession(tokens);
  const [tours] = await Promise.all([readTours(member), recordSignIn(member.id)]);
  return {
    kind: "signed_in",
    pendingTour: tours === null ? null : pendingTourFor(member.role, tours),
  };
}

/** The person as their access record has them, once they may come in; null when they may not. */
async function admitted(memberId: string): Promise<Member | null> {
  const member = await readAccount(memberId);
  if (member?.active !== true) return null;
  if (member.onboardedAt !== null) return mayUsePortal(member, Date.now()) ? member : null;
  const onboarded = await completeOnboarding(memberId);
  if (onboarded === "unavailable") throw new PortalUnavailableError();
  return onboarded === "done" ? member : null;
}

/** Whether a setup link still fits its account: a reset for a member, an invitation for a guest. */
export async function mayChoosePassword({
  memberId,
  flow,
}: Pick<PasswordProgress, "flow" | "memberId">): Promise<Member | null> {
  const member = await readAccount(memberId);
  return member?.active === true && expectedPasswordFlow(member.onboardedAt) === flow
    ? member
    : null;
}

export type NewPasswordOutcome =
  /** The link's account can no longer use it. */
  | "invalid_link"
  /** Medplum did not take that password; another one may do. */
  | "refused"
  /** Nobody can say whether the password changed. */
  | "unconfirmed"
  /** It changed, but the reset could not be recorded. */
  | "unrecorded"
  /** It changed, and the person has to sign in themselves. */
  | "sign_in"
  /** It changed, and the authenticator is next. */
  | "factor";

/** Sets the password a setup link was for, then signs in with it as far as the second factor. */
export async function choosePassword(
  progress: PasswordProgress,
  password: string,
): Promise<NewPasswordOutcome> {
  const member = await mayChoosePassword(progress);
  if (member === null) {
    await endProgress();
    return "invalid_link";
  }
  try {
    if (!(await setPassword(progress.grant, password))) return "refused";
  } catch {
    return "unconfirmed";
  }
  await dropGrant(member.id).catch(() => undefined);
  await endProgress();
  if (progress.flow === "recovery" && (await recordPasswordReset(member.id)) !== "done") {
    return "unrecorded";
  }
  try {
    return (await trySignIn(member.email, password)) === "factor" ? "factor" : "sign_in";
  } catch {
    return "sign_in";
  }
}
