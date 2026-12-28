import "server-only";

import { z } from "zod";

import { idFrom, recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { RECORD, SYSTEM } from "@/platform/medplum/names";
import { boolean, fields, instant, native, version, whole } from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { authorIn, authorRef, authorSchema } from "@/platform/session/member";

/* Who may sign clinical records. The permission is a record of its own that an administrator turns
   on and off for one person; no role carries it, not even an administrator's. */

const signerFields = fields({
  userId: native(z.string().min(1)),
  enabled: boolean("signing-enabled"),
  version: version("record-version"),
  configuredBy: native(authorSchema),
  configuredAt: instant("configured-at"),
});
export type SignerGrant = RecordOf<typeof signerFields>;
type StoredSignerGrant = SignerGrant & { readonly resource: Stored<Basic> };

export const toSignerGrant = (grant: SignerGrant): Basic => ({
  resourceType: "Basic",
  code: recordCode(RECORD.signer),
  subject: refTo("Practitioner", grant.userId),
  author: authorRef(grant.configuredBy),
  extension: signerFields.write(grant),
});

const fromSignerGrant = (resource: Stored<Basic>): StoredSignerGrant => ({
  ...whole(signerFields.schema, {
    ...signerFields.read(resource),
    userId: idFrom(resource.subject, "Practitioner"),
    configuredBy: authorIn(resource.author),
  }),
  resource,
});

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
