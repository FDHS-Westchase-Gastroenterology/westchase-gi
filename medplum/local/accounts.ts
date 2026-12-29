import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  allOk,
  badRequest,
  conflict,
  forbidden,
  notFound,
  OperationOutcomeError,
  tooManyRequests,
} from "@medplum/core";
import type { WithId } from "@medplum/core";
import type {
  AccessPolicy,
  ProjectMembership,
  User,
  UserSecurityRequest,
} from "@medplum/fhirtypes";
import { z } from "zod";

import type { LocalRepository } from "./repository";
import { newTotpKey, totpCode } from "./totp";

/* The account side of a Medplum server, as far as this app uses it: signing in with a password and
   an authenticator, tokens, one-time password links, and the project administrator's endpoints. It
   gives the answers the pinned server gives, because the app reads those and nothing else. */

const LOGIN_MS = 10 * 60_000;
const MAX_WRONG_CODES = 5;
const REFRESH_GRACE_MS = 30_000;
/** The server shows an image of the setup address. Here a dot stands in for it. */
const DOT =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
/** Stands in for the public list of leaked passwords that the server looks a new one up in. */
const LEAKED = new Set(["password1234", "correct horse battery staple"]);

export interface Login {
  readonly id: string;
  readonly userId: string;
  readonly membershipId: string;
  readonly challenge: string;
  readonly offline: boolean;
  readonly startedAt: number;
  offeredKey: string | null;
  wrongCodes: number;
  code: string | null;
  refresh: { current: string; previous: string | null; rotatedAt: number } | null;
  revoked: boolean;
}

export interface UserSession {
  readonly loginId: string;
  readonly policy: AccessPolicy | undefined;
  readonly admin: boolean;
  /** The record of the person. */
  readonly author: string;
}

const loginSchema = z.object({
  email: z.string(),
  password: z.string(),
  projectId: z.string(),
  scope: z.string().default("openid"),
  codeChallenge: z.string(),
  codeChallengeMethod: z.literal("S256"),
});
const proofSchema = z.object({ login: z.string(), token: z.string() });
const resetSchema = z.object({
  email: z.string(),
  projectId: z.string(),
  sendEmail: z.literal(false),
});
const newPasswordSchema = z.object({
  id: z.string(),
  secret: z.string(),
  password: z.string().min(8),
});
const forcedPasswordSchema = z.object({ email: z.string(), password: z.string().min(8) });
const referenceSchema = z.object({ reference: z.string() });
const inviteSchema = z.object({
  resourceType: z.literal("Practitioner"),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  email: z.string().min(1),
  scope: z.literal("project"),
  sendEmail: z.literal(false),
  mfaRequired: z.boolean().optional(),
  accessPolicy: referenceSchema.optional(),
  membership: z.object({ profile: referenceSchema }),
});
const membershipSchema = z.looseObject({
  resourceType: z.literal("ProjectMembership"),
  id: z.string(),
  active: z.boolean().optional(),
  accessPolicy: referenceSchema.optional(),
});

/** An invalid body is refused the way the server refuses one. */
function parsed<Shape extends z.ZodType>(shape: Shape, body: unknown): z.output<Shape> {
  const result = shape.safeParse(body);
  if (!result.success) throw new OperationOutcomeError(badRequest("Invalid request"));
  return result.data;
}

const refuse = (reason: string) => new OperationOutcomeError(badRequest(reason));
const hashed = (password: string) => createHash("sha256").update(password).digest("hex");
const newSecret = () => randomBytes(16).toString("hex");
const idOf = (reference: { reference?: string } | undefined) =>
  reference?.reference?.split("/").at(1) ?? "";

export class LocalAccounts {
  readonly projectId: string;
  /** One code that every authenticator accepts, for a person trying the local portal. */
  fixedCode: string | null = null;
  readonly #repository: () => LocalRepository;
  readonly #logins = new Map<string, Login>();
  readonly #usedCodes = new Set<string>();

  constructor(repository: () => LocalRepository, projectId: string = randomUUID()) {
    this.projectId = projectId;
    this.#repository = repository;
  }

  async #users(query: Record<string, string>): Promise<readonly WithId<User>[]> {
    return this.#repository().searchType("User", new URLSearchParams(query).toString());
  }

  async #userWith(email: string): Promise<WithId<User> | null> {
    const wanted = email.toLowerCase();
    const users = await this.#users({ _count: "1000" });
    return users.find((user) => user.email === wanted) ?? null;
  }

  async #membershipOf(userId: string): Promise<WithId<ProjectMembership> | null> {
    const memberships = await this.#repository().searchType(
      "ProjectMembership",
      new URLSearchParams({ _count: "1000" }).toString(),
    );
    return memberships.find(({ user }) => idOf(user) === userId) ?? null;
  }

  /** What a sign-in that is under way may do next, in the server's words. */
  #next(login: Login, user: User): unknown {
    if (user.mfaEnrolled === true) {
      return { login: login.id, mfaRequired: true, mfaMethods: ["totp"], email: user.email };
    }
    login.offeredKey ??= newTotpKey();
    const uri = new URL(`otpauth://totp/Westchase%20GI:${encodeURIComponent(user.email ?? "")}`);
    uri.search = new URLSearchParams({
      secret: login.offeredKey,
      issuer: "Westchase GI",
      period: "30",
      digits: "6",
      algorithm: "SHA1",
    }).toString();
    return {
      login: login.id,
      mfaEnrollRequired: true,
      enrollUri: uri.toString(),
      enrollQrCode: DOT,
      allowedMfaMethods: ["totp"],
    };
  }

  async signIn(body: unknown): Promise<unknown> {
    const request = parsed(loginSchema, body);
    const user = await this.#userWith(request.email);
    const membership = user === null ? null : await this.#membershipOf(user.id);
    if (
      user === null ||
      membership === null ||
      membership.active === false ||
      request.projectId !== this.projectId ||
      user.passwordHash !== hashed(request.password)
    ) {
      throw refuse("Email or password is invalid");
    }
    const login: Login = {
      id: randomUUID(),
      userId: user.id,
      membershipId: membership.id,
      challenge: request.codeChallenge,
      offline: request.scope.split(" ").includes("offline_access"),
      startedAt: Date.now(),
      offeredKey: null,
      wrongCodes: 0,
      code: null,
      refresh: null,
      revoked: false,
    };
    this.#logins.set(login.id, login);
    return this.#next(login, user);
  }

  async prove(body: unknown): Promise<unknown> {
    const { login: loginId, token } = parsed(proofSchema, body);
    const login = this.#logins.get(loginId);
    if (login === undefined || login.revoked) throw refuse("Login revoked");
    if (Date.now() - login.startedAt > LOGIN_MS) throw refuse("Login expired");
    if (login.code !== null) throw refuse("Login already granted");
    const user = await this.#repository().readResource<WithId<User>>("User", login.userId);
    const key = user.mfaEnrolled === true ? user.mfaSecret : login.offeredKey;
    const used = `${user.id}:${token}`;
    const now = Date.now();
    const right =
      token === this.fixedCode ||
      (typeof key === "string" &&
        !this.#usedCodes.has(used) &&
        [now, now - 30_000, now + 30_000].some((at) => totpCode(key, at) === token));
    if (!right) {
      login.wrongCodes += 1;
      if (login.wrongCodes >= 20) throw new OperationOutcomeError(tooManyRequests);
      if (login.wrongCodes >= MAX_WRONG_CODES) login.revoked = true;
      throw refuse("Invalid MFA token");
    }
    this.#usedCodes.add(used);
    if (user.mfaEnrolled !== true) {
      await this.#repository().updateResource<User>({
        ...user,
        mfaEnrolled: true,
        mfaMethod: ["totp"],
        mfaSecret: login.offeredKey ?? undefined,
      });
    }
    login.code = randomBytes(16).toString("hex");
    return { login: login.id, code: login.code };
  }

  /** The sign-in that a code or a refresh token is worth, or null when it is worth none. */
  redeem(form: URLSearchParams): Login | null {
    if (form.get("grant_type") === "authorization_code") {
      const code = form.get("code");
      const login = [...this.#logins.values()].find((each) => each.code === code);
      const proof = createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url");
      if (login === undefined || login.revoked || login.refresh !== null) return null;
      if (login.challenge !== proof) return null;
      login.refresh = { current: newSecret(), previous: null, rotatedAt: Date.now() };
      return login;
    }
    const token = form.get("refresh_token");
    const login = [...this.#logins.values()].find(
      ({ refresh }) =>
        refresh !== null && token !== null && [refresh.current, refresh.previous].includes(token),
    );
    if (login?.refresh == null || login.revoked) return null;
    if (token !== login.refresh.current) {
      // The one before still works for a moment; after that, someone else has it.
      if (Date.now() - login.refresh.rotatedAt < REFRESH_GRACE_MS) return login;
      login.revoked = true;
      return null;
    }
    login.refresh = { current: newSecret(), previous: token, rotatedAt: Date.now() };
    return login;
  }

  /** What a sign-in may do now, or null once it is over or its membership is. */
  async sessionOf(loginId: string): Promise<UserSession | null> {
    const login = this.#logins.get(loginId);
    if (login === undefined || login.revoked) return null;
    const memberships = await this.#repository().searchType("ProjectMembership", "_count=1000");
    const membership = memberships.find(({ id }) => id === login.membershipId);
    if (membership === undefined || membership.active === false) return null;
    return {
      loginId,
      policy: await this.#policyOf(membership),
      admin: membership.admin === true,
      author: membership.profile.reference ?? "system",
    };
  }

  async #policyOf({ accessPolicy }: ProjectMembership): Promise<AccessPolicy | undefined> {
    if (accessPolicy === undefined) return undefined;
    return this.#repository().readResource<AccessPolicy>("AccessPolicy", idOf(accessPolicy));
  }

  /** What a client that was deployed as a record may do, once it has shown its secret. */
  async clientOf(
    clientId: string,
    secret: string,
  ): Promise<{ readonly policy: AccessPolicy | undefined; readonly admin: boolean } | null> {
    const repository = this.#repository();
    const clients = await repository.searchType("ClientApplication", "_count=1000");
    const client = clients.find(({ id }) => id === clientId);
    if (client?.status !== "active" || client.secret === undefined || client.secret !== secret) {
      return null;
    }
    const memberships = await repository.searchType("ProjectMembership", "_count=1000");
    const membership = memberships.find(
      ({ active, profile }) =>
        active !== false && profile.reference === `ClientApplication/${clientId}`,
    );
    if (membership === undefined) return null;
    return { policy: await this.#policyOf(membership), admin: membership.admin === true };
  }

  /** The body of a token answer for a sign-in. */
  async answerFor(login: Login, accessToken: string, seconds: number): Promise<unknown> {
    const memberships = await this.#repository().searchType("ProjectMembership", "_count=1000");
    const membership = memberships.find(({ id }) => id === login.membershipId);
    return {
      token_type: "Bearer",
      expires_in: seconds,
      scope: login.offline ? "openid offline_access" : "openid",
      access_token: accessToken,
      ...(login.offline && login.refresh !== null ? { refresh_token: login.refresh.current } : {}),
      project: { reference: `Project/${this.projectId}` },
      profile: membership?.profile,
    };
  }

  revoke(loginId: string): void {
    const login = this.#logins.get(loginId);
    if (login !== undefined) login.revoked = true;
  }

  #revokeAll(userId: string): void {
    for (const login of this.#logins.values()) if (login.userId === userId) login.revoked = true;
  }

  async #ask(user: WithId<User>, type: "invite" | "reset"): Promise<void> {
    const repository = this.#repository();
    const requests = await repository.searchType("UserSecurityRequest", "_count=1000");
    for (const earlier of requests) {
      if (idOf(earlier.user) === user.id && earlier.type === type && earlier.used !== true) {
        // One at a time, in the store's own order.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        await repository.updateResource<UserSecurityRequest>({ ...earlier, used: true });
      }
    }
    await repository.createResource<UserSecurityRequest>({
      resourceType: "UserSecurityRequest",
      type,
      user: { reference: `User/${user.id}` },
      secret: newSecret(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
  }

  async askForReset(body: unknown): Promise<unknown> {
    const { email, projectId } = parsed(resetSchema, body);
    const user = projectId === this.projectId ? await this.#userWith(email) : null;
    if (user !== null) await this.#ask(user, "reset");
    return allOk;
  }

  async #choose(user: WithId<User>, password: string): Promise<void> {
    if (LEAKED.has(password)) throw refuse("Password found in breach database");
    await this.#repository().updateResource<User>({ ...user, passwordHash: hashed(password) });
    this.#revokeAll(user.id);
  }

  async choosePassword(body: unknown): Promise<unknown> {
    const { id, secret, password } = parsed(newPasswordSchema, body);
    const repository = this.#repository();
    const requests = await repository.searchType("UserSecurityRequest", "_count=1000");
    const request = requests.find((each) => each.id === id);
    if (request?.secret !== secret) throw refuse("Incorrect secret");
    if (request.used === true) throw refuse("Already used");
    const user = await repository.readResource<WithId<User>>("User", idOf(request.user));
    await this.#choose(user, password);
    await repository.updateResource<UserSecurityRequest>({ ...request, used: true });
    return allOk;
  }

  /** A project administrator's request, below `/admin/projects/`. */
  async administer(method: string, path: string, body: unknown): Promise<unknown> {
    if (path === "setpassword") {
      const { email, password } = parsed(forcedPasswordSchema, body);
      const user = await this.#userWith(email);
      if (user === null) throw refuse("User not found");
      await this.#choose(user, password);
      return allOk;
    }
    const [projectId, area, membershipId = "", ...rest] = path.split("/");
    if (projectId !== this.projectId) throw new OperationOutcomeError(forbidden);
    if (area === "invite" && method === "POST") return this.#invite(body);
    if (area !== "members") throw new OperationOutcomeError(notFound);
    const membership = await this.#repository().readResource<WithId<ProjectMembership>>(
      "ProjectMembership",
      membershipId,
    );
    if (rest.join("/") === "mfa/reset" && method === "POST") return this.#resetFactor(membership);
    if (rest.length > 0) throw new OperationOutcomeError(notFound);
    if (method === "GET") return membership;
    if (method === "DELETE") return this.#removeMember(membership);
    const next = parsed(membershipSchema, body);
    if (next.id !== membership.id) throw new OperationOutcomeError(forbidden);
    return this.#repository().updateResource<ProjectMembership>({
      ...membership,
      active: next.active,
      accessPolicy: next.accessPolicy,
    });
  }

  async #invite(body: unknown): Promise<unknown> {
    const invite = parsed(inviteSchema, body);
    const repository = this.#repository();
    const email = invite.email.toLowerCase();
    const known = await this.#userWith(email);
    if (known !== null && idOf(known.project) !== this.projectId) {
      throw new OperationOutcomeError(conflict("User is already a member of this project"));
    }
    const profileId = idOf(invite.membership.profile);
    await repository.readResource("Practitioner", profileId);
    if (invite.accessPolicy !== undefined) {
      await repository.readResource("AccessPolicy", idOf(invite.accessPolicy));
    }
    const user =
      known ??
      (await repository.createResource<User>({
        resourceType: "User",
        firstName: invite.firstName,
        lastName: invite.lastName,
        email,
        passwordHash: hashed(newSecret()),
        project: { reference: `Project/${this.projectId}` },
        mfaRequired: invite.mfaRequired,
      }));
    if (known === null) await this.#ask(user, "invite");
    const membership: ProjectMembership = {
      resourceType: "ProjectMembership",
      project: { reference: `Project/${this.projectId}` },
      user: { reference: `User/${user.id}` },
      profile: invite.membership.profile,
      accessPolicy: invite.accessPolicy,
    };
    const existing = await this.#membershipOf(user.id);
    return existing === null
      ? repository.createResource(membership)
      : repository.updateResource<ProjectMembership>({ ...existing, ...membership });
  }

  async #removeMember(membership: WithId<ProjectMembership>): Promise<unknown> {
    const repository = this.#repository();
    await repository.deleteResource("ProjectMembership", membership.id);
    await repository.deleteResource("User", idOf(membership.user));
    this.#revokeAll(idOf(membership.user));
    return allOk;
  }

  async #resetFactor(membership: ProjectMembership): Promise<unknown> {
    const repository = this.#repository();
    const user = await repository.readResource<WithId<User>>("User", idOf(membership.user));
    if (user.mfaEnrolled !== true) throw refuse("User is not enrolled in MFA method: totp");
    await repository.updateResource<User>({
      ...user,
      mfaEnrolled: false,
      mfaMethod: [],
      mfaSecret: newTotpKey(),
    });
    return allOk;
  }

  /** Makes a finished account for a fictional person, for seeding. */
  async enroll({
    memberId,
    email,
    name,
    password,
    policyId,
    key = newTotpKey(),
  }: Readonly<{
    memberId: string;
    email: string;
    name: string;
    password: string;
    policyId?: string;
    key?: string;
  }>): Promise<{ readonly key: string }> {
    const repository = this.#repository();
    const user = await repository.createResource<User>({
      resourceType: "User",
      firstName: name,
      lastName: name,
      email: email.toLowerCase(),
      emailVerified: true,
      passwordHash: hashed(password),
      project: { reference: `Project/${this.projectId}` },
      mfaRequired: true,
      mfaEnrolled: true,
      mfaMethod: ["totp"],
      mfaSecret: key,
    });
    await repository.createResource<ProjectMembership>({
      resourceType: "ProjectMembership",
      project: { reference: `Project/${this.projectId}` },
      user: { reference: `User/${user.id}` },
      profile: { reference: `Practitioner/${memberId}` },
      accessPolicy: policyId === undefined ? undefined : { reference: `AccessPolicy/${policyId}` },
    });
    return { key };
  }
}
