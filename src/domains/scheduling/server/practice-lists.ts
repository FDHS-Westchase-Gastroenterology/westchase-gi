import "server-only";

import type { SchedulingFailureCode } from "@/domains/scheduling/contract/commands";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";

import { inNameOrder, inOrder, readPractice } from "./practice";
import type { Practice } from "./practice";

/* Who and what can be chosen, for the pickers. */

interface Choice {
  readonly id: string;
  readonly name: string;
}

type ChoicesOutcome =
  | { readonly ok: false; readonly code: SchedulingFailureCode }
  | { readonly ok: true; readonly items: readonly Choice[] };

async function readChoices(
  actor: Pick<Actor, "id">,
  action: string,
  choose: (practice: Practice) => readonly Choice[],
  reader: FhirReader | undefined,
): Promise<ChoicesOutcome> {
  return answerRead<ChoicesOutcome>(actor, {
    action,
    reader,
    assemble: async (fhir) => {
      const items = choose(await readPractice(fhir)).map(({ id, name }) => ({ id, name }));
      return { ok: true, items };
    },
    shows: () => null,
  });
}

/** The practice's active providers by name. */
export const readProviderChoices = async (
  actor: Pick<Actor, "id">,
  reader?: FhirReader,
): Promise<ChoicesOutcome> =>
  readChoices(
    actor,
    "schedule.providers",
    ({ providers }) => inNameOrder(providers.filter(({ active }) => active)),
    reader,
  );

/** The types a visit can be booked as, in the order Settings gives them. */
export const readTypeChoices = async (
  actor: Pick<Actor, "id">,
  reader?: FhirReader,
): Promise<ChoicesOutcome> =>
  readChoices(
    actor,
    "schedule.types",
    ({ types }) => inOrder(types.filter(({ active }) => active)),
    reader,
  );
