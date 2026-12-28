import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { z } from "zod";

import { AUTH_READ_DEADLINE_MS, boundedFetch } from "@/platform/http/bounded-reads";
import { medplumBaseUrl, requiredSetting } from "@/platform/medplum/settings";

import { PortalUnavailableError } from "./availability";

/* Medplum's sign-in protocol, spoken only from this server: password, then a code from an
   authenticator app, then an authorization code exchanged under PKCE. The browser sees none of it
   but the setup key of an authenticator it is enrolling. Medplum's own messages are read here and
   go no further, because some of them repeat what was typed. */

/** What signing in has reached. `refused` never says whether the account exists. */
export type SignInStep =
  | { readonly kind: "refused" }
  /** Medplum is counting this person's tries and wants them to wait. */
  | { readonly kind: "throttled" }
  | { readonly kind: "code"; readonly login: string }
  | {
      readonly kind: "enroll";
      readonly login: string;
      /** The authenticator's `otpauth:` address, and the same as an image. */
      readonly setupUri: string;
      readonly setupImage: string;
    }
  /** The factor is proven; the code is worth one token exchange. */
  | { readonly kind: "granted"; readonly login: string; readonly code: string };

export interface TokenPair {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Milliseconds since 1970. */
  readonly accessExpiresAt: number;
  /** The staff member's Practitioner id. */
  readonly memberId: string;
}

export interface Verifier {
  readonly verifier: string;
  readonly challenge: string;
}

/** A PKCE pair. The verifier stays in the server's own store until the exchange. */
export function newVerifier(): Verifier {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

const portalClient = () => requiredSetting("MEDPLUM_PORTAL_CLIENT_ID");

const stepSchema = z.object({
  login: z.string().min(1),
  code: z.string().min(1).optional(),
  mfaRequired: z.boolean().optional(),
  mfaEnrollRequired: z.boolean().optional(),
  enrollUri: z.string().startsWith("otpauth://").optional(),
  enrollQrCode: z.string().startsWith("data:image/png;base64,").optional(),
});

const tokensSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  profile: z.object({ reference: z.string().startsWith("Practitioner/") }),
});

/** Sends one request and returns its status and JSON; an outage throws PortalUnavailableError. */
async function post(
  path: string,
  body: Readonly<Record<string, string>> | URLSearchParams,
  accessToken?: string,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const form = body instanceof URLSearchParams;
  try {
    const response = await boundedFetch(AUTH_READ_DEADLINE_MS, {
      writeDeadlineMs: AUTH_READ_DEADLINE_MS,
    })(new URL(path, medplumBaseUrl()), {
      method: "POST",
      headers: {
        "content-type": form ? "application/x-www-form-urlencoded" : "application/json",
        ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }),
      },
      body: form ? body : JSON.stringify(body),
      cache: "no-store",
    });
    if (response.status >= 500) throw new PortalUnavailableError();
    const answer: unknown = await response.json().catch(() => null);
    return { status: response.status, body: answer };
  } catch (error) {
    if (error instanceof PortalUnavailableError) throw error;
    throw new PortalUnavailableError();
  }
}

function toStep({ status, body }: Awaited<ReturnType<typeof post>>): SignInStep {
  if (status === 429) return { kind: "throttled" };
  if (status !== 200) return { kind: "refused" };
  const step = stepSchema.safeParse(body);
  if (!step.success) throw new PortalUnavailableError();
  const { login, code, mfaRequired, mfaEnrollRequired, enrollUri, enrollQrCode } = step.data;
  if (mfaEnrollRequired === true && enrollUri !== undefined && enrollQrCode !== undefined) {
    return { kind: "enroll", login, setupUri: enrollUri, setupImage: enrollQrCode };
  }
  if (mfaRequired === true) return { kind: "code", login };
  return code === undefined ? { kind: "refused" } : { kind: "granted", login, code };
}

/** Starts a sign-in with a password. */
export async function startSignIn(
  { email, password }: Readonly<{ email: string; password: string }>,
  challenge: string,
): Promise<SignInStep> {
  return toStep(
    await post("auth/login", {
      email,
      password,
      projectId: requiredSetting("MEDPLUM_PROJECT_ID"),
      clientId: portalClient(),
      scope: "openid offline_access",
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
    }),
  );
}

/** Answers with the authenticator's code, which also confirms an enrollment that is waiting. */
export const proveFactor = async (login: string, token: string): Promise<SignInStep> =>
  toStep(await post("auth/mfa/verify", { login, token }));

/** The tokens of an answer, or null when Medplum refused to give any. */
function toTokens({ status, body }: Awaited<ReturnType<typeof post>>): TokenPair | null {
  if (status === 429) throw new PortalUnavailableError();
  if (status !== 200) return null;
  const tokens = tokensSchema.safeParse(body);
  if (!tokens.success) return null;
  return {
    accessToken: tokens.data.access_token,
    refreshToken: tokens.data.refresh_token,
    accessExpiresAt: Date.now() + tokens.data.expires_in * 1000,
    memberId: tokens.data.profile.reference.slice("Practitioner/".length),
  };
}

/**
 * Whether Medplum holds this sign-in to a role's policy. An account without one has the run of the
 * project, and a project administrator too, so both can read what no role may.
 */
async function isConfined(accessToken: string): Promise<boolean> {
  const { status } = await post(
    "fhir/R4/AccessPolicy/_search",
    new URLSearchParams({ _count: "1" }),
    accessToken,
  );
  if (status === 429) throw new PortalUnavailableError();
  return status === 403;
}

/** Ends a sign-in with the tokens of its account, unless that account could do anything. */
export async function exchangeCode(code: string, verifier: string): Promise<TokenPair | null> {
  const tokens = toTokens(
    await post(
      "oauth2/token",
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: portalClient(),
        code,
        code_verifier: verifier,
      }),
    ),
  );
  if (tokens === null || (await isConfined(tokens.accessToken))) return tokens;
  console.error("[session] an account that no role's policy holds was turned away");
  await revokeSignIn(tokens.accessToken);
  return null;
}

export const refreshTokens = async (refreshToken: string): Promise<TokenPair | null> =>
  toTokens(
    await post(
      "oauth2/token",
      new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
    ),
  );

/** Revokes the sign-in a token belongs to. A token that no longer works has nothing to revoke. */
export async function revokeSignIn(accessToken: string): Promise<void> {
  await post("oauth2/logout", {}, accessToken);
}

/** A provider's one-time right to set one account's password. It never leaves this server. */
export interface PasswordGrant {
  readonly id: string;
  readonly secret: string;
}

/**
 * Sets a password and ends every sign-in the account had. False when Medplum refused: the grant is
 * spent or late, or the password is on a list of leaked ones.
 */
export async function setPassword(grant: PasswordGrant, password: string): Promise<boolean> {
  const { status } = await post("auth/setpassword", {
    id: grant.id,
    secret: grant.secret,
    password,
  });
  if (status === 429) throw new PortalUnavailableError();
  return status === 200;
}
