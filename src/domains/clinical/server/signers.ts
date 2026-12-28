import "server-only";

import { MedplumFailure } from "@/platform/medplum/failure";
import {
  booleanIn,
  extBoolean,
  extInstant,
  extInteger,
  idFrom,
  instantIn,
  integerIn,
  recordCode,
  refTo,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { authorIn, authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

/* Who may sign clinical records. The permission is a record of its own that an administrator turns
   on and off for one person; no role carries it, not even an administrator's. */

export interface SignerGrant {
  readonly userId: string;
  readonly enabled: boolean;
  readonly version: number;
  readonly configuredBy: Author;
  readonly configuredAt: string;
}

export interface StoredSignerGrant extends SignerGrant {
  readonly resource: Stored<Basic>;
}

export const toSignerGrant = (grant: SignerGrant): Basic => ({
  resourceType: "Basic",
  code: recordCode(RECORD.signer),
  subject: refTo("Practitioner", grant.userId),
  author: authorRef(grant.configuredBy),
  extension: [
    ...extBoolean("signing-enabled", grant.enabled),
    ...extInteger("record-version", grant.version),
    ...extInstant("configured-at", grant.configuredAt),
  ],
});

function fromSignerGrant(resource: Stored<Basic>): StoredSignerGrant {
  const userId = idFrom(resource.subject, "Practitioner");
  const enabled = booleanIn(resource, "signing-enabled");
  const version = integerIn(resource, "record-version");
  const configuredBy = authorIn(resource.author);
  const configuredAt = instantIn(resource, "configured-at");
  if (
    userId === null ||
    enabled === null ||
    version === null ||
    configuredBy === null ||
    configuredAt === null
  ) {
    throw new MedplumFailure("integrity");
  }
  return { userId, enabled, version, configuredBy, configuredAt, resource };
}

const SIGNERS = { code: token(SYSTEM.record, RECORD.signer) };

/** Every permission anyone was ever given or refused. */
export async function readSignerGrants(reader: FhirReader): Promise<readonly StoredSignerGrant[]> {
  const { matches } = await reader.all("Basic", SIGNERS);
  return matches.map((grant) => fromSignerGrant(grant));
}

/** One person's permission, or null when nobody ever decided about them. */
export async function readSignerGrant(
  reader: FhirReader,
  userId: string,
): Promise<StoredSignerGrant | null> {
  const found = await reader.only("Basic", { ...SIGNERS, subject: `Practitioner/${userId}` });
  return found === null ? null : fromSignerGrant(found);
}

export const maySign = async (reader: FhirReader, userId: string): Promise<boolean> =>
  (await readSignerGrant(reader, userId))?.enabled === true;
