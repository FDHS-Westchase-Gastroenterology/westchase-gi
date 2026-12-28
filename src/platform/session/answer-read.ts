import "server-only";

import { recordAccess } from "@/platform/medplum/access-evidence";
import type { Access } from "@/platform/medplum/access-evidence";
import { logFailure, MedplumFailure, MedplumNotConfigured } from "@/platform/medplum/failure";
import { consistently } from "@/platform/medplum/revision";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { PortalUnavailableError } from "@/platform/session/availability";

import { staffReader } from "./reader";

/* How a screen reads: as the person who asks, from one moment of the practice, and with proof of
   who saw what before anything is shown. */

export interface StaffRead<Answer> {
  /** What is looked at, such as `schedule.week`. */
  readonly action: string;
  readonly assemble: (reader: FhirReader) => Promise<Answer>;
  /** What the answer shows of patients; null when it shows nothing of any. */
  readonly shows: (answer: Answer) => Pick<Access, "about" | "count"> | null;
  /** Reads as somebody else, in a test. */
  readonly reader?: FhirReader | undefined;
}

const isFailure = (error: unknown) =>
  error instanceof MedplumFailure ||
  error instanceof MedplumNotConfigured ||
  error instanceof PortalUnavailableError;

/** Answers a read, or says that it is unavailable: never a part of it, and never without proof. */
export async function answerRead<Answer>(
  actor: Pick<Actor, "id">,
  { action, assemble, shows, reader }: StaffRead<Answer>,
): Promise<Answer | { readonly ok: false; readonly code: "unavailable" }> {
  try {
    const fhir = reader ?? (await staffReader());
    const answer = await consistently(fhir, async () => assemble(fhir));
    const shown = shows(answer);
    if (shown !== null) await recordAccess(actor.id, { action, ...shown });
    return answer;
  } catch (error) {
    if (!isFailure(error)) throw error;
    logFailure(action, error);
    return { ok: false, code: "unavailable" };
  }
}
