import "server-only";

import type { z } from "zod";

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

type Outcome = { readonly ok: true } | { readonly ok: false };

type Found<Answer> = Extract<Answer, { readonly ok: true }>;
type Shown = Pick<Access, "about" | "count"> | null;

const isFound = <Answer extends Outcome>(answer: Answer): answer is Found<Answer> => answer.ok;

interface StaffRead<Answer> {
  /** What is looked at, such as `schedule.week`. */
  readonly action: string;
  readonly assemble: (reader: FhirReader) => Promise<Answer>;
  /** What an answer shows of patients; null when it shows nothing of any. */
  readonly shows: (answer: Found<Answer>) => Shown;
  /** Reads as somebody else, in a test. */
  readonly reader?: FhirReader | undefined;
}

const isFailure = (error: unknown) =>
  error instanceof MedplumFailure ||
  error instanceof MedplumNotConfigured ||
  error instanceof PortalUnavailableError;

/** Answers a read, or says that it is unavailable: never a part of it, and never without proof. */
export async function answerRead<Answer extends Outcome>(
  actor: Pick<Actor, "id">,
  { action, assemble, shows, reader }: StaffRead<Answer>,
): Promise<Answer | { readonly ok: false; readonly code: "unavailable" }> {
  try {
    const fhir = reader ?? (await staffReader());
    const answer = await consistently(fhir, async () => assemble(fhir));
    const shown = isFound(answer) ? shows(answer) : null;
    if (shown !== null) await recordAccess(actor.id, { action, ...shown });
    return answer;
  } catch (error) {
    if (!isFailure(error)) throw error;
    logFailure(action, error);
    return { ok: false, code: "unavailable" };
  }
}

/** A read that is asked something: the question is checked before anything is looked up. */
interface Question<Schema extends z.ZodType, Answer> {
  readonly action: string;
  readonly input: Schema;
  /** The answer to a question that does not make sense. */
  readonly invalid: NoInfer<Extract<Answer, { readonly ok: false }>>;
  readonly assemble: (
    reader: FhirReader,
    input: z.output<Schema>,
    actor: Pick<Actor, "id">,
  ) => Promise<Answer>;
  readonly shows: (answer: Found<Answer>, input: z.output<Schema>) => Shown;
}

/** The function that answers a question for whoever asks it. */
export const readerOf = <Schema extends z.ZodType, Answer extends Outcome>({
  action,
  input: schema,
  invalid,
  assemble,
  shows,
}: Question<Schema, Answer>) => {
  const invalidAnswer = Object.freeze({ ...invalid });
  return async (
    actor: Pick<Actor, "id">,
    input: z.input<Schema>,
    reader?: FhirReader,
  ): Promise<Answer | { readonly ok: false; readonly code: "unavailable" }> => {
    const asked = schema.safeParse(input);
    return asked.success
      ? answerRead(actor, {
          action,
          reader,
          assemble: async (fhir) => assemble(fhir, asked.data, actor),
          shows: (answer: Found<Answer>) => shows(answer, asked.data),
        })
      : invalidAnswer;
  };
};
