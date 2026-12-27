import "server-only";

import type { Recipient } from "@/domains/notifications/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  booleanIn,
  codeable,
  codeIn,
  extBoolean,
  extInstant,
  instantIn,
} from "@/platform/medplum/fhir";
import type { Organization, OrganizationContact, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

/* The addresses that hear about new requests are contacts of the practice's own `Organization`.
   Only administrators and the services that send may read them. */

export interface StoredRecipient extends Recipient {
  readonly addedAt: string;
}

const NEW_REQUESTS = "new-request";

const isRecipient = (contact: OrganizationContact) =>
  codeIn(contact.purpose, SYSTEM.delivery) === NEW_REQUESTS;

export async function readPractice(reader: FhirReader): Promise<Stored<Organization>> {
  const practice = await reader.only("Organization", {
    identifier: token(IDENTIFIER.practice, PRACTICE),
  });
  // Deployment creates it. An app that made its own would send nobody anything.
  if (practice === null) throw new MedplumFailure("integrity");
  return practice;
}

/** Every address on the list, on or paused, oldest first. */
export const recipientsOf = (practice: Organization): readonly StoredRecipient[] =>
  (practice.contact ?? [])
    .filter((contact) => isRecipient(contact))
    .map((contact) => {
      const email = contact.telecom?.find((point) => point.system === "email")?.value;
      if (contact.id === undefined || email === undefined) throw new MedplumFailure("integrity");
      return {
        id: contact.id,
        email,
        label: contact.name?.text ?? null,
        active: booleanIn(contact, "recipient-active") === true,
        addedAt: instantIn(contact, "recipient-added-at") ?? "",
      };
    })
    .toSorted((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id));

/** The practice with exactly these addresses on its list. */
export function withRecipients(
  practice: Organization,
  recipients: readonly StoredRecipient[],
): Organization {
  const { contact = [], ...rest } = practice;
  const others = contact.filter((one) => !isRecipient(one));
  const contacts = [
    ...others,
    ...recipients.map(({ id, email, label, active, addedAt }) => ({
      id,
      purpose: codeable(SYSTEM.delivery, NEW_REQUESTS),
      ...(label === null ? {} : { name: { text: label } }),
      telecom: [{ system: "email" as const, value: email }],
      extension: [
        ...extBoolean("recipient-active", active),
        ...extInstant("recipient-added-at", addedAt === "" ? null : addedAt),
      ],
    })),
  ];
  return contacts.length === 0 ? rest : { ...rest, contact: contacts };
}
