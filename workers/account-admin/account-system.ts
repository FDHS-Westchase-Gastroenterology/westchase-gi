import { randomBytes } from "node:crypto";

import { AUTH_READ_DEADLINE_MS, boundedFetch } from "@/platform/http/bounded-reads";
import { tokenFor } from "@/platform/medplum/clients";
import { MedplumFailure } from "@/platform/medplum/failure";
import { idFrom, refTo } from "@/platform/medplum/fhir";
import type { ProjectMembership, Stored } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";
import { medplumBaseUrl, requiredSetting } from "@/platform/medplum/settings";
import type { PasswordGrant } from "@/platform/session/identity-provider";
import type { StaffRole } from "@/platform/session/roles";

/* Medplum's account system, reached with the project administrator's credential. That credential
   can do far more than this, so what it is used for is the list of functions below: nothing here
   takes a path, a policy or a body from its caller, and no other file of this repository has it. */

/** The access policy each role signs in with (medplum/policies). */
const POLICY = {
  staff: "staff",
  admin: "portal-administrator",
} as const satisfies Record<StaffRole, string>;

const WRITE_DEADLINE_MS = 10_000;

/** Medplum understood the request and would not do it. */
class AccountRefusal extends Error {
  override readonly name = "AccountRefusal";
}

async function send(method: "DELETE" | "POST", path: string, body?: object): Promise<void> {
  const token = await tokenFor("account-worker");
  let status: number;
  try {
    const response = await boundedFetch(AUTH_READ_DEADLINE_MS, {
      writeDeadlineMs: WRITE_DEADLINE_MS,
    })(new URL(path, medplumBaseUrl()), {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
    });
    ({ status } = response);
    // The answers repeat names and addresses, and nothing here needs them.
    await response.body?.cancel();
  } catch {
    throw new MedplumFailure("ambiguous");
  }
  if (status >= 500 || status === 429) throw new MedplumFailure("ambiguous", status);
  if (status >= 400) throw new AccountRefusal(`Medplum refused an account request (${status})`);
}

const project = () => `admin/projects/${encodeURIComponent(requiredSetting("MEDPLUM_PROJECT_ID"))}`;
const memberPath = (membership: Stored<ProjectMembership>) =>
  `${project()}/members/${encodeURIComponent(membership.id)}`;

export interface Account {
  readonly memberId: string;
  readonly email: string;
  readonly displayName: string;
}

/** The person's membership in the project, or null when Medplum has no account for them. */
export const readMembership = async (
  reader: FhirReader,
  memberId: string,
): Promise<Stored<ProjectMembership> | null> =>
  reader.only("ProjectMembership", { profile: `Practitioner/${memberId}` });

async function policyFor(reader: FhirReader, role: StaffRole) {
  const policy = await reader.only("AccessPolicy", { "name:exact": POLICY[role] });
  // Without its policy an account could do anything, so none is made or changed.
  if (policy === null) throw new MedplumFailure("integrity");
  return refTo("AccessPolicy", policy.id);
}

/** Gives a person an account with a role, or finishes one that was begun. */
export async function openAccount(
  reader: FhirReader,
  account: Account,
  role: StaffRole,
): Promise<void> {
  const accessPolicy = await policyFor(reader, role);
  if ((await readMembership(reader, account.memberId)) !== null) {
    await giveRole(reader, account.memberId, role);
    return;
  }
  await send("POST", `${project()}/invite`, {
    resourceType: "Practitioner",
    // Both are required. Nobody is shown them: the portal's own record has the person's name.
    firstName: account.displayName,
    lastName: "Staff",
    email: account.email,
    scope: "project",
    sendEmail: false,
    mfaRequired: true,
    accessPolicy,
    membership: { profile: refTo("Practitioner", account.memberId) },
  });
}

async function change(
  reader: FhirReader,
  memberId: string,
  to: (membership: Stored<ProjectMembership>) => ProjectMembership,
): Promise<void> {
  const membership = await readMembership(reader, memberId);
  if (membership === null) throw new MedplumFailure("integrity");
  await send("POST", memberPath(membership), to(membership));
}

/** Lets an account do what its role may, and nothing else. */
export async function giveRole(
  reader: FhirReader,
  memberId: string,
  role: StaffRole,
): Promise<void> {
  const accessPolicy = await policyFor(reader, role);
  await change(reader, memberId, (membership) => ({
    ...membership,
    access: undefined,
    admin: false,
    active: true,
    accessPolicy,
  }));
}

/** Ends an account's access. The account stays, so that what it did keeps its author. */
export async function closeAccount(reader: FhirReader, memberId: string): Promise<void> {
  if ((await readMembership(reader, memberId)) === null) return;
  await change(reader, memberId, (membership) => ({ ...membership, active: false }));
}

/**
 * Ends the access of every person who is not held to exactly one role's policy. Medplum gives an
 * account without a policy the run of the project, and a project administrator more than that.
 * Answers with how many there were.
 */
export async function closeUnbound(reader: FhirReader): Promise<number> {
  const [people, ...policies] = await Promise.all([
    reader.all("ProjectMembership", { "profile-type": "Practitioner" }),
    policyFor(reader, "staff"),
    policyFor(reader, "admin"),
  ]);
  const known = new Set(policies.map(({ reference }) => reference));
  const unbound = people.matches.filter(
    ({ active, admin, access, accessPolicy }) =>
      active !== false &&
      (admin === true || access !== undefined || !known.has(accessPolicy?.reference ?? "")),
  );
  for (const membership of unbound) {
    // One account at a time: Medplum counts these requests.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await send("POST", memberPath(membership), { ...membership, active: false });
  }
  return unbound.length;
}

/** Removes an account that nobody has used. */
export async function removeAccount(reader: FhirReader, memberId: string): Promise<void> {
  const membership = await readMembership(reader, memberId);
  if (membership !== null) await send("DELETE", memberPath(membership));
}

async function hasFactor(reader: FhirReader, userId: string): Promise<boolean> {
  const user = await reader.read("User", userId);
  if (user === null) throw new MedplumFailure("integrity");
  return user.mfaEnrolled === true;
}

/** Forgets an account's authenticator and password, and ends every sign-in it has. */
export async function clearSignIn(reader: FhirReader, { memberId, email }: Account): Promise<void> {
  const membership = await readMembership(reader, memberId);
  const userId = idFrom(membership?.user, "User");
  if (membership === null || userId === null) throw new MedplumFailure("integrity");
  if (await hasFactor(reader, userId)) {
    try {
      await send("POST", `${memberPath(membership)}/mfa/reset`, { method: "totp" });
    } catch (error) {
      // Medplum also mails the person, and can answer that this failed after the reset was made.
      if (await hasFactor(reader, userId)) throw error;
    }
  }
  await send("POST", "admin/projects/setpassword", {
    email,
    password: randomBytes(48).toString("base64url"),
  });
}

/** A new right to set the account's password. The one before it stops working. */
export async function newGrant(
  reader: FhirReader,
  { memberId, email }: Account,
): Promise<PasswordGrant> {
  const membership = await readMembership(reader, memberId);
  const userId = idFrom(membership?.user, "User");
  if (userId === null) throw new MedplumFailure("integrity");
  await send("POST", "auth/resetpassword", {
    email,
    projectId: requiredSetting("MEDPLUM_PROJECT_ID"),
    sendEmail: false,
  });
  const { matches } = await reader.all("UserSecurityRequest", { user: `User/${userId}` });
  const open = matches
    .filter(({ type, used }) => type === "reset" && used !== true)
    .toSorted((a, b) => b.meta.lastUpdated.localeCompare(a.meta.lastUpdated))
    .at(0);
  if (open === undefined) throw new MedplumFailure("ambiguous");
  return { id: open.id, secret: open.secret };
}
