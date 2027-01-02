import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { AUTH_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";
import { readerFor } from "@/platform/medplum/clients";
import { isOutage, MedplumFailure } from "@/platform/medplum/failure";
import { registerPreviewRequestScope } from "@/platform/preview/runtime";

import { PortalUnavailableError } from "./availability";
import { SESSION_COOKIE, sessionCookie } from "./cookies";
import type { TokenPair } from "./identity-provider";
import { readMember } from "./member";
import type { Member } from "./member";
import { readMemberState, toursIn } from "./member-state";
import type { StaffTourRecord } from "./member-state";
import type { StaffRole } from "./roles";
import { closeSession, openSession, readSession } from "./sessions";
import type { PortalSession } from "./sessions";
import { roleTour, toursForRole } from "./tours";
import type { StaffTour } from "./tours";

const previewRequestScope = cache((): object => ({}));
registerPreviewRequestScope(previewRequestScope);

export interface PortalSessionUser {
  /** The staff member's Practitioner id. */
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: StaffRole;
  readonly onboardedAt: string;
  /** The account's tour records, one per tour it has been offered. */
  readonly tours: readonly StaffTourRecord[];
  /** The tour the portal runs now: one started from Help, else the role's tour on first sign-in. */
  readonly pendingTour: StaffTour | null;
}

/** Who an operation is done for: the signed-in staff member, as requireRole returned them. */
export type Actor = Readonly<Pick<PortalSessionUser, "email" | "id" | "role">>;

interface RequireRoleOptions {
  unauthenticated?: "redirect" | "throw";
}

export class PortalAuthorizationError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403) {
    super(status === 401 ? "Unauthenticated" : "Forbidden");
    this.name = "PortalAuthorizationError";
    this.status = status;
  }
}

/** A tour started from Help runs first; otherwise the role's tour runs until it has a record. */
export function pendingTourFor(
  role: StaffRole,
  tours: readonly StaffTourRecord[],
): StaffTour | null {
  const own = roleTour(role);
  const open = new Set<StaffTour>(toursForRole(role));
  const pending = tours.flatMap(({ status, tour }) =>
    status === "pending" && open.has(tour) ? [tour] : [],
  );
  if (pending.includes(own)) return own;
  return pending.at(0) ?? (tours.some((record) => record.tour === own) ? null : own);
}

const sessionHandle = async (): Promise<string | null> => {
  const jar = await cookies();
  const handle = jar.get(SESSION_COOKIE)?.value;
  return handle === undefined || handle === "" ? null : handle;
};

const currentSession = cache(async (): Promise<PortalSession | null> => {
  const handle = await sessionHandle();
  return handle === null ? null : readSession(handle);
});

/** Whether a sign-in from that time still counts, and its owner may use the portal now. */
export const mayUsePortal = (
  member: Member,
  openedAt: number,
): member is Member & { readonly onboardedAt: string } =>
  member.active &&
  member.onboardedAt !== null &&
  (member.signInsSince === null || openedAt >= Date.parse(member.signInsSince));

/** The access of the person who holds a token, read with that token, so Medplum has a say too. */
async function readOwnAccess({
  accessToken,
  memberId,
}: Readonly<Pick<PortalSession, "accessToken" | "memberId">>): Promise<{
  readonly member: Member;
  readonly tours: readonly StaffTourRecord[];
} | null> {
  const reader = readerFor(accessToken, AUTH_READ_DEADLINE_MS);
  try {
    const [member, state] = await Promise.all([
      readMember(reader, memberId),
      // An unreadable tour record starts no tour: a returning person is never interrupted by it.
      readMemberState(reader, memberId).then(toursIn, () => null),
    ]);
    if (member === null) return null;
    return { member, tours: state ?? [{ ...SEEN, tour: roleTour(member.role) }] };
  } catch (error) {
    if (error instanceof MedplumFailure && error.kind === "refused") return null;
    if (isOutage(error)) throw new PortalUnavailableError();
    throw error;
  }
}

const SEEN = { status: "skipped", recordedAt: new Date(0).toISOString() } as const;

/**
 * The signed-in staff member, from the store and Medplum and never from the browser: an active,
 * onboarded person whose sign-in proved a second factor. Null means there is no such person;
 * PortalUnavailableError means that could not be checked.
 */
export const getSessionUser = cache(async (): Promise<PortalSessionUser | null> => {
  const session = await currentSession();
  if (session === null) return null;
  const access = await readOwnAccess(session);
  if (access === null || !mayUsePortal(access.member, session.openedAt)) {
    // Access was taken away since: the tokens this sign-in still holds are ended too.
    await endStoredSession();
    return null;
  }
  const { member, tours } = access;
  if (member.email === "" || member.displayName === "") return null;
  return {
    id: member.id,
    email: member.email,
    displayName: member.displayName,
    role: member.role,
    onboardedAt: member.onboardedAt,
    tours,
    pendingTour: pendingTourFor(member.role, tours),
  };
});

/** The signed-in person's own token, for reads that their access policy should decide. */
export async function sessionAccessToken(): Promise<string> {
  const session = await currentSession();
  if (session === null) throw new PortalAuthorizationError(401);
  return session.accessToken;
}

/** Starts a portal session under a new handle. Whatever the browser held before is ended. */
export async function beginSession(tokens: Readonly<TokenPair>): Promise<void> {
  await endStoredSession();
  const { handle, maxAgeSeconds } = await openSession(tokens);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, handle, sessionCookie(maxAgeSeconds));
}

/** Ends the sign-in in the store and at Medplum. A store that is down leaves it to run out. */
async function endStoredSession(): Promise<void> {
  const handle = await sessionHandle();
  if (handle === null) return;
  await closeSession(handle).catch(() => {
    console.error("[portal-auth] a sign-in could not be ended");
  });
}

/** Signs the browser out. */
export async function endSession(): Promise<void> {
  await endStoredSession();
  const jar = await cookies();
  jar.set(SESSION_COOKIE, "", sessionCookie(0));
}

/**
 * Enforces the portal role hierarchy close to the protected operation:
 * staff accepts active staff or admins; admin accepts active admins only. When
 * access could not be checked, PortalUnavailableError reaches the caller.
 */
export async function requireRole(
  requiredRole: StaffRole,
  options: Readonly<RequireRoleOptions> = {},
): Promise<PortalSessionUser> {
  const sessionUser = await getSessionUser();

  if (sessionUser === null) {
    if (options.unauthenticated === "throw") {
      throw new PortalAuthorizationError(401);
    }
    redirect("/admin/login");
  }

  if (requiredRole === "admin" && sessionUser.role !== "admin") {
    throw new PortalAuthorizationError(403);
  }

  return sessionUser;
}

/** For an operation only administrators may run: refuses anyone else, whichever caller it has. */
export function assertAdmin(actor: Actor): void {
  if (actor.role !== "admin") throw new PortalAuthorizationError(403);
}

/** Route-handler role guard returning an error Response (401, 403, or 503) on denial or outage. */
export async function requireRouteRole(role: StaffRole): Promise<Response | null> {
  try {
    await requireRole(role, { unauthenticated: "throw" });
    return null;
  } catch (error) {
    if (!(error instanceof PortalAuthorizationError)) {
      return new Response("Unavailable", { status: 503 });
    }
    return new Response(error.status === 401 ? "Unauthenticated" : "Forbidden", {
      status: error.status,
    });
  }
}
