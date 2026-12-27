import "server-only";

import {
  booleanIn,
  codeAmong,
  codeable,
  extBoolean,
  extInstant,
  hasResourceType,
  idFrom,
  instantIn,
  otherExtensions,
  refTo,
} from "@/platform/medplum/fhir";
import type { Practitioner, PractitionerRole, Stored } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";

import { STAFF_ROLES } from "./roles";
import type { StaffRole } from "./roles";

/* Who works here, and what they may do. A `Practitioner` names the person; a `PractitionerRole`
   coded with a staff role grants the portal, and a clinician without one has no access. The role
   record changes only through guarded commands, so taking access away is ordered against every
   other command, however long the account system takes to follow. */

export interface Member {
  /** The Practitioner's id: the staff id everywhere in the portal. */
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: StaffRole;
  /** False once deactivated, and while a change to this person's access is being carried out. */
  readonly active: boolean;
  readonly onboardedAt: string | null;
  readonly access: Stored<PractitionerRole>;
  readonly person: Stored<Practitioner>;
}

const EXTENSIONS = ["onboarded-at", "access-held"] as const;

const isStaffRole = (code: string | null): code is StaffRole =>
  STAFF_ROLES.some((role) => role === code);

export const isStaffAccess = (access: PractitionerRole) =>
  codeAmong(access.code, SYSTEM.staffRole) !== null;

export const displayNameOf = (person: Practitioner): string => {
  const name = person.name?.at(0);
  return (name?.text ?? [...(name?.given ?? []), name?.family].filter(Boolean).join(" ")).trim();
};

export const emailOf = (person: Practitioner): string =>
  person.telecom?.find((contact) => contact.system === "email")?.value?.toLowerCase() ?? "";

export function toMember(
  person: Stored<Practitioner>,
  access: Stored<PractitionerRole>,
): Member | null {
  const role = codeAmong(access.code, SYSTEM.staffRole);
  if (!isStaffRole(role) || idFrom(access.practitioner, "Practitioner") !== person.id) return null;
  return {
    id: person.id,
    email: emailOf(person),
    displayName: displayNameOf(person),
    role,
    active: access.active === true && booleanIn(access, "access-held") !== true,
    onboardedAt: instantIn(access, "onboarded-at"),
    access,
    person,
  };
}

/** The access record of a person with this role, active state and onboarding time. */
export function toStaffAccess(
  personId: string,
  state: {
    readonly role: StaffRole;
    readonly active: boolean;
    readonly held: boolean;
    readonly onboardedAt: string | null;
  },
  current?: PractitionerRole,
): PractitionerRole {
  return {
    ...current,
    resourceType: "PractitionerRole",
    active: state.active,
    practitioner: refTo("Practitioner", personId),
    code: [codeable(SYSTEM.staffRole, state.role)],
    extension: [
      ...otherExtensions(current, EXTENSIONS),
      ...extInstant("onboarded-at", state.onboardedAt),
      ...extBoolean("access-held", state.held ? true : null),
    ],
  };
}

/** Everyone with a staff role, whether or not they may sign in now. */
export async function readMembers(reader: FhirReader): Promise<readonly Member[]> {
  const { matches, included } = await reader.all("PractitionerRole", {
    role: `${SYSTEM.staffRole}|`,
    _include: "PractitionerRole:practitioner",
  });
  const people = new Map(
    included
      .filter((resource): resource is Stored<Practitioner> =>
        hasResourceType(resource, "Practitioner"),
      )
      .map((person) => [person.id, person]),
  );
  return matches.flatMap((access) => {
    const person = people.get(idFrom(access.practitioner, "Practitioner") ?? "");
    const member = person === undefined ? null : toMember(person, access);
    return member === null ? [] : [member];
  });
}

/** One person's staff access, or null when they have none. */
export async function readMember(reader: FhirReader, id: string): Promise<Member | null> {
  const [person, access] = await Promise.all([
    reader.read("Practitioner", id),
    reader.all("PractitionerRole", {
      practitioner: `Practitioner/${id}`,
      role: `${SYSTEM.staffRole}|`,
    }),
  ]);
  // Two access records for one person contradict each other, so neither is believed.
  if (person === null || access.matches.length !== 1) return null;
  return toMember(person, access.matches[0]);
}
