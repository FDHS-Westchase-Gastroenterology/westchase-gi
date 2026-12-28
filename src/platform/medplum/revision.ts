import "server-only";

import manifest from "#medplum/manifest.json";

import { MedplumFailure } from "./failure";
import { instantIn, isRecord, stringIn } from "./fhir";
import type { Basic, Stored } from "./fhir";
import { IDENTIFIER, PRACTICE, RECORD } from "./names";
import { token } from "./search";
import type { FhirReader } from "./search";

/* The one record every guarded command replaces. Two commands that read the same calendar both
   try to move it on from the same version, and only one can. */

/** The revision's id never changes, so it is looked up once per process. */
let knownId: string | null = null;

/** Forgets which record it is, for a test that changes the server under the app. */
export function forgetRevision(): void {
  knownId = null;
}

export async function readRevision(reader: FhirReader): Promise<Stored<Basic>> {
  if (knownId !== null) {
    const revision = await reader.read("Basic", knownId);
    if (revision !== null && isRecord(revision, RECORD.revision)) return revision;
    knownId = null;
  }
  // Deployment creates exactly one. A missing or second record is never repaired here.
  const revision = await reader.only("Basic", {
    identifier: token(IDENTIFIER.practice, PRACTICE),
  });
  if (revision === null || !isRecord(revision, RECORD.revision)) {
    throw new MedplumFailure("integrity");
  }
  knownId = revision.id;
  return revision;
}

/** Whether an operator holds every write back for now. */
export const isHeld = (revision: Basic) => instantIn(revision, "writes-held-at") !== null;

/** Whether the project has the policies and profiles this app was built with. */
export const isDeployed = (revision: Basic) =>
  stringIn(revision, "definitions-digest") === manifest.digest;

/**
 * Refuses to go on while an operator holds writes, or when the project does not have the policies
 * and profiles this app was built with. The access policies refuse the same commit on the server.
 */
export function assertWritable(revision: Basic): void {
  const held = isHeld(revision);
  if (!held && isDeployed(revision)) return;
  console.error(
    held
      ? "[medplum] writes are held by an operator"
      : "[medplum] the project was deployed with other definitions than this app",
  );
  throw new MedplumFailure("unavailable");
}

const SNAPSHOT_ATTEMPTS = 4;

/**
 * Assembles an answer from several reads that no command may split: when the practice revision
 * moved meanwhile, the reads are done again, so a page never pairs a visit from before a commit
 * with its request from after it. A check that failed over such a pair is done again too.
 */
export async function consistently<Answer>(
  reader: FhirReader,
  assemble: () => Promise<Answer>,
): Promise<Answer> {
  let before = await readRevision(reader);
  for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt += 1) {
    // Each attempt exists only because the one before it was overtaken.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const [result] = await Promise.allSettled([assemble()]);
    const after = await readRevision(reader);
    if (after.meta.versionId === before.meta.versionId) {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    }
    before = after;
  }
  throw new MedplumFailure("unavailable");
}
