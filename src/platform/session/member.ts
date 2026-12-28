import "server-only";

import { z } from "zod";

import {
  booleanIn,
  codeAmong,
  codeable,
  extensionOf,
  hasResourceType,
  idFrom,
  refTo,
} from "@/platform/medplum/fhir";
import type { Practitioner, PractitionerRole, Reference, Stored } from "@/platform/medplum/fhir";
import { extensionUrl, SYSTEM } from "@/platform/medplum/names";
import {
  code,
  fields,
  flag,
  group,
  instant,
  native,
  orNone,
  orNull,
  reference,
} from "@/platform/medplum/record-fields";
import type { Field, RecordOf } from "@/platform/medplum/record-fields";
import type { FhirReader } from "@/platform/medplum/search";

import { STAFF_ROLES } from "./roles";

/* Who works here, and what they may do. A `Practitioner` names the person; a `PractitionerRole`
   coded with a staff role grants the portal, and a clinician without one has no access. The role
   record changes only through guarded commands, so taking access away is ordered against every
   other command, however long the account system takes to follow. */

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

/** `sending` is written before the email goes out, so an end nobody saw leaves it there. */
const SETUP_EMAIL_STATES = ["sending", "accepted", "failed"] as const;

/** An account change on its way. There is never a second one for the same person beside it. */
const accountChange = fields({
  kind: code("kind", z.enum(ACCOUNT_CHANGES)),
  /** The `staff-intent` record that says what was asked, by whom and how far it has come. */
  intent: reference("intent", "Basic"),
  /** The role it gives, when it changes the role. */
  role: orNone(code("role", z.enum(STAFF_ROLES))),
});

const accessFields = fields({
  role: native(z.enum(STAFF_ROLES)),
  /** False once deactivated. */
  active: native(z.boolean()),
  onboardedAt: orNull(instant("onboarded-at")),
  /** Set while a change that takes something away is being carried out: nobody may sign in. */
  held: flag("access-held"),
  /** Every sign-in from before this time is over, whatever its session says. */
  signInsSince: orNull(instant("sign-ins-since")),
  /** The change to this account that the account worker has yet to carry out. A mark nobody can
   * read still means that something is under way. */
  change: orNull(
    group("account-change", {
      ...accountChange,
      schema: accountChange.schema.catch({ kind: "role", intent: "", role: null }),
    }),
  ),
  /** What became of the last email with a setup link, while the person has not finished setup. */
  setupEmail: orNone(
    group(
      "setup-email",
      fields({ state: code("state", z.enum(SETUP_EMAIL_STATES)), at: instant("at") }),
    ),
  ),
});

/** The part of a person's access that commands change. */
export type AccessState = RecordOf<typeof accessFields>;

export interface Member extends Omit<AccessState, "held"> {
  /** The Practitioner's id: the staff id everywhere in the portal. */
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  /** False once deactivated, and while a change to this person's access is being carried out. */
  readonly active: boolean;
  readonly access: Stored<PractitionerRole>;
  readonly person: Stored<Practitioner>;
}

/**
 * Who did something: a person on the staff by id, or, for work from before the move to Medplum
 * whose author has no account here, the address it was recorded under.
 */
export type Author = { readonly id: string } | { readonly email: string };

export const authorSchema: z.ZodType<Author> = z.union([
  z.object({ id: z.string() }),
  z.object({ email: z.string() }),
]);

export const authorRef = (author: Author): Reference<Practitioner> =>
  "id" in author ? refTo("Practitioner", author.id) : { display: author.email };

export function authorIn(reference: Reference | undefined): Author | null {
  const id = idFrom(reference, "Practitioner");
  if (id !== null) return { id };
  return reference?.display === undefined ? null : { email: reference.display };
}

/** Who did it, as a fact of a record. */
export const author = (name: string): Field<Author> => ({
  names: [name],
  schema: authorSchema,
  write: (value) => [{ url: extensionUrl(name), valueReference: authorRef(value) }],
  read: (element) => authorIn(extensionOf(element, name)?.valueReference),
});

export const displayNameOf = (person: Practitioner): string => {
  const name = person.name?.at(0);
  return (name?.text ?? [...(name?.given ?? []), name?.family].filter(Boolean).join(" ")).trim();
};

export const emailOf = (person: Practitioner): string =>
  person.telecom?.find((contact) => contact.system === "email")?.value?.toLowerCase() ?? "";

function toMember(person: Stored<Practitioner>, access: Stored<PractitionerRole>): Member | null {
  const state = accessFields.schema.safeParse({
    ...accessFields.read(access),
    role: codeAmong(access.code, SYSTEM.staffRole),
    active: access.active === true,
  });
  if (!state.success || idFrom(access.practitioner, "Practitioner") !== person.id) return null;
  const { held, active, ...rest } = state.data;
  return {
    ...rest,
    id: person.id,
    email: emailOf(person),
    displayName: displayNameOf(person),
    active: active && !held,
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
export const toStaffAccess = (
  personId: string,
  state: AccessState,
  current?: PractitionerRole,
): PractitionerRole => ({
  ...current,
  resourceType: "PractitionerRole",
  active: state.active,
  practitioner: refTo("Practitioner", personId),
  code: [codeable(SYSTEM.staffRole, state.role)],
  extension: accessFields.write(state, current),
});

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
