import "server-only";

import type { FhirReader } from "@/platform/medplum/search";
import { displayNameOf, emailOf } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

/* The names behind the staff ids that records carry. A record keeps an id, and for work from
   before the move an address, so a name corrected in Settings is right everywhere at once. */

export interface StaffDirectory {
  /** The address each staff id signs in with. */
  readonly emails: ReadonlyMap<string, string>;
  /** The display name behind each address, in lower case, whether or not its account is active. */
  readonly names: ReadonlyMap<string, string>;
}

export const NO_STAFF: StaffDirectory = { emails: new Map(), names: new Map() };

export async function readStaffDirectory(reader: FhirReader): Promise<StaffDirectory> {
  const { matches } = await reader.all("Practitioner");
  const emails = new Map<string, string>();
  const names = new Map<string, string>();
  for (const person of matches) {
    const email = emailOf(person);
    const name = displayNameOf(person);
    if (email === "") continue;
    emails.set(person.id, email);
    if (name !== "") names.set(email, name);
  }
  return { emails, names };
}

const UNKNOWN_AUTHOR = "Unknown staff";

/** The address that stands for whoever did something, which every list keys names by. */
export function authorEmail({ emails }: StaffDirectory, author: Author | null): string {
  if (author === null) return UNKNOWN_AUTHOR;
  return "email" in author
    ? author.email.trim().toLowerCase()
    : (emails.get(author.id) ?? UNKNOWN_AUTHOR);
}

/** Whoever did something, as a record's history names them: an id only for someone on the staff. */
export const personIn = (directory: StaffDirectory, author: Author) => ({
  id: "id" in author ? author.id : null,
  email: authorEmail(directory, author),
});

/** The display name behind an address, or the address when nobody here is known by it. */
export function displayNameOrEmail(names: ReadonlyMap<string, string>, email: string): string {
  const name = names.get(email.trim().toLowerCase());
  return name !== undefined && name !== "" ? name : email;
}

/** Display name (falling back to email) for a staff author. */
export const staffDisplayName = (staff: StaffDirectory, author: Author): string =>
  displayNameOrEmail(staff.names, authorEmail(staff, author));
