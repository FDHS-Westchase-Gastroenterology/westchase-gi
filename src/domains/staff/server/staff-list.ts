import "server-only";

import type { SetupEmailStatus, StaffMember } from "@/domains/staff/contract/accounts";
import { idFrom } from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { readMembers } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import { lastSignInIn } from "@/platform/session/member-state";
import { staffReader } from "@/platform/session/reader";

import { givenRole } from "./management";

interface StaffList {
  /** People who have signed in first, by name, then pending invites, oldest first. */
  readonly staff: StaffMember[];
  /** Nobody could say when people last signed in, which is not the same as never. */
  readonly signInReadFailed: boolean;
}

/** An email whose end nobody saw may or may not have arrived. */
const UNCONFIRMED_AFTER_MS = 5 * 60_000;

function setupEmailStatus({ change, setupEmail }: Member, now: number): SetupEmailStatus | null {
  if (change?.kind === "invite" || change?.kind === "resend" || change?.kind === "reset-factor") {
    return "queued";
  }
  if (setupEmail === null) return null;
  if (setupEmail.state === "accepted") return "sent";
  if (setupEmail.state === "failed") return "failed";
  return now - Date.parse(setupEmail.at) > UNCONFIRMED_AFTER_MS ? "unconfirmed" : "queued";
}

async function readLastSignIns(reader: FhirReader): Promise<ReadonlyMap<string, string> | null> {
  try {
    const { matches } = await reader.all("Basic", { code: token(SYSTEM.record, RECORD.member) });
    return new Map(
      matches.flatMap((state) => {
        const id = idFrom(state.subject, "Practitioner");
        const at = lastSignInIn(state);
        return id === null || at === null ? [] : [[id, at] as const];
      }),
    );
  } catch {
    return null;
  }
}

/** Every active account and pending invite. Throws when they cannot be read. */
export async function readStaffList(reader?: FhirReader, now = Date.now()): Promise<StaffList> {
  const from = reader ?? (await staffReader());
  const [members, signIns] = await Promise.all([readMembers(from), readLastSignIns(from)]);
  const staff = members
    .filter((member) => member.access.active === true)
    .map((member) => ({
      id: member.id,
      email: member.email,
      displayName: member.displayName,
      role: givenRole(member),
      onboardedAt: member.onboardedAt,
      invitedAt: member.access.period?.start ?? null,
      lastSignInAt: signIns?.get(member.id) ?? null,
      changing: member.change !== null && member.change.kind !== "password-reset",
      setupEmail: setupEmailStatus(member, now),
    }))
    .toSorted(
      (a, b) =>
        Number(a.onboardedAt === null) - Number(b.onboardedAt === null) ||
        (a.onboardedAt === null
          ? (a.invitedAt ?? "").localeCompare(b.invitedAt ?? "")
          : a.displayName.localeCompare(b.displayName)),
    );
  return { staff, signInReadFailed: signIns === null };
}
