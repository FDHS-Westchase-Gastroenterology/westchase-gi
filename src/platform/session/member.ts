import "server-only";

import {
  booleanIn,
  codeAmong,
  codeable,
  codeOf,
  extBoolean,
  extCode,
  extensionOf,
  extGroup,
  extInstant,
  extReference,
  hasResourceType,
  idFrom,
  instantIn,
  otherExtensions,
  referenceIn,
  refTo,
} from "@/platform/medplum/fhir";
import type { Practitioner, PractitionerRole, Reference, Stored } from "@/platform/medplum/fhir";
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
  /** Every sign-in from before this time is over, whatever its session says. */
  readonly signInsSince: string | null;
  /** The change to this account that the account worker has yet to carry out. */
  readonly change: AccountChange | null;
  /** What became of the last email with a setup link, while the person has not finished setup. */
  readonly setupEmail: SetupEmail | null;
  readonly access: Stored<PractitionerRole>;
  readonly person: Stored<Practitioner>;
}

export const ACCOUNT_CHANGES = [
  "invite",
  "resend",
  "role",
  "deactivate",
  "cancel-invite",
  "reset-factor",
  "password-reset",
] as const;
export type AccountChangeKind = (typeof ACCOUNT_CHANGES)[number];

/** An account change on its way. There is never a second one for the same person beside it. */
export interface AccountChange {
  readonly kind: AccountChangeKind;
  /** The `staff-intent` record that says what was asked, by whom and how far it has come. */
  readonly intent: string;
  /** The role it gives, when it changes the role. */
  readonly role: StaffRole | null;
}

/** `sending` is written before the email goes out, so an end nobody saw leaves it there. */
export const SETUP_EMAIL_STATES = ["sending", "accepted", "failed"] as const;
export interface SetupEmail {
  readonly state: (typeof SETUP_EMAIL_STATES)[number];
  readonly at: string;
}

/** The part of a person's access that commands change. */
export type AccessState = Readonly<
  Pick<Member, "change" | "onboardedAt" | "role" | "setupEmail" | "signInsSince">
> & {
  /** False once deactivated. */
  readonly active: boolean;
  /** Set while a change that takes something away is being carried out: nobody may sign in. */
  readonly held: boolean;
};

const EXTENSIONS = [
  "onboarded-at",
  "access-held",
  "sign-ins-since",
  "account-change",
  "setup-email",
] as const;

const isStaffRole = (code: string | null): code is StaffRole =>
  STAFF_ROLES.some((role) => role === code);

/**
 * Who did something: a person on the staff by id, or, for work from before the move to Medplum
 * whose author has no account here, the address it was recorded under.
 */
export type Author = { readonly id: string } | { readonly email: string };

export const authorRef = (author: Author): Reference<Practitioner> =>
  "id" in author ? refTo("Practitioner", author.id) : { display: author.email };

export function authorIn(reference: Reference | undefined): Author | null {
  const id = idFrom(reference, "Practitioner");
  if (id !== null) return { id };
  return reference?.display === undefined ? null : { email: reference.display };
}

export const isStaffAccess = (access: PractitionerRole) =>
  codeAmong(access.code, SYSTEM.staffRole) !== null;

export const displayNameOf = (person: Practitioner): string => {
  const name = person.name?.at(0);
  return (name?.text ?? [...(name?.given ?? []), name?.family].filter(Boolean).join(" ")).trim();
};

export const emailOf = (person: Practitioner): string =>
  person.telecom?.find((contact) => contact.system === "email")?.value?.toLowerCase() ?? "";

function changeIn(access: PractitionerRole): AccountChange | null {
  const group = extensionOf(access, "account-change");
  if (group === undefined) return null;
  const code = codeOf(group, "kind");
  const kind = ACCOUNT_CHANGES.find((each) => each === code);
  const intent = referenceIn(group, "intent", "Basic");
  // A mark nobody can read still means that something is under way.
  if (kind === undefined || intent === null) return { kind: "role", intent: "", role: null };
  const role = codeOf(group, "role");
  return { kind, intent, role: isStaffRole(role) ? role : null };
}

function setupEmailIn(access: PractitionerRole): SetupEmail | null {
  const group = extensionOf(access, "setup-email");
  const code = codeOf(group, "state");
  const at = instantIn(group, "at");
  const state = SETUP_EMAIL_STATES.find((each) => each === code);
  return state === undefined || at === null ? null : { state, at };
}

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
    signInsSince: instantIn(access, "sign-ins-since"),
    change: changeIn(access),
    setupEmail: setupEmailIn(access),
    access,
    person,
  };
}

/** The state an access record holds, for a command that changes part of it. */
export const accessStateOf = (member: Member): AccessState => ({
  role: member.role,
  active: member.access.active === true,
  held: booleanIn(member.access, "access-held") === true,
  onboardedAt: member.onboardedAt,
  signInsSince: member.signInsSince,
  change: member.change,
  setupEmail: member.setupEmail,
});

/** A person's access record in that state. */
export function toStaffAccess(
  personId: string,
  state: AccessState,
  current?: PractitionerRole,
): PractitionerRole {
  const { change, setupEmail } = state;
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
      ...extInstant("sign-ins-since", state.signInsSince),
      ...(change === null
        ? []
        : [
            extGroup("account-change", [
              ...extCode("kind", change.kind),
              ...extReference("intent", "Basic", change.intent),
              ...extCode("role", change.role),
            ]),
          ]),
      ...(setupEmail === null
        ? []
        : [
            extGroup("setup-email", [
              ...extCode("state", setupEmail.state),
              ...extInstant("at", setupEmail.at),
            ]),
          ]),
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
