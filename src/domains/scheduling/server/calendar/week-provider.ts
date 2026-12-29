import "server-only";

import { z } from "zod";

import type { OpenTimeType } from "@/domains/scheduling/contract/appointment-card";
import type { Named, SchedulingReadOutcome } from "@/domains/scheduling/contract/commands";
import type {
  RememberWeekProviderOutcome,
  WeekProviderOutcome,
} from "@/domains/scheduling/contract/grid-contracts";
import {
  bookableProviders,
  inNameOrder,
  inOrder,
  readPractice,
} from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { connectAs } from "@/platform/medplum/clients";
import { failed } from "@/platform/medplum/command";
import type { MedplumConnection } from "@/platform/medplum/connection";
import { isOutage, logFailure, MedplumFailure } from "@/platform/medplum/failure";
import {
  extReference,
  otherExtensions,
  recordCode,
  referenceIn,
  refTo,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD } from "@/platform/medplum/names";
import { FhirReader, token } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";

/* Whose week the Schedule opens on. It is each person's own habit and not the practice's business,
   so it has its own record, moves nothing else on and leaves no history anyone reads. */

type SaveOutcome = RememberWeekProviderOutcome;

/** Read as the app and only ever for the person who asks: staff cannot look up each other's. */
const readPreference = async (
  connection: MedplumConnection,
  staffId: string,
): Promise<Stored<Basic> | null> =>
  new FhirReader(connection).only("Basic", { identifier: token(IDENTIFIER.preference, staffId) });

const rememberedIn = (preference: Basic | null) =>
  referenceIn(preference ?? undefined, "week-provider", "Practitioner");

/** The record that remembers whose week a staff member opened. */
export const toPreference = (staffId: string, providerId: string, current?: Basic): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.preference),
  subject: refTo("Practitioner", staffId),
  identifier: [{ system: IDENTIFIER.preference, value: staffId }],
  extension: [
    ...otherExtensions(current, ["week-provider"]),
    ...extReference("week-provider", "Practitioner", providerId),
  ],
});

/** The provider a staff member last opened, or the first one while they have none. */
export async function readWeekProvider(
  actor: Pick<Actor, "id">,
  reader?: FhirReader,
): Promise<WeekProviderOutcome> {
  return answerRead<WeekProviderOutcome>(actor, {
    action: "schedule.week_provider",
    reader,
    assemble: async (fhir) => {
      const [practice, preference] = await Promise.all([
        readPractice(fhir),
        connectAs("members").then(async (members) => readPreference(members, actor.id)),
      ]);
      const providers = bookableProviders(practice);
      const wanted = rememberedIn(preference);
      const isRemembered = providers.some(({ id }) => id === wanted);
      return {
        ok: true,
        providerId: isRemembered ? wanted : (providers.at(0)?.id ?? null),
        remembered: isRemembered,
      };
    },
    shows: () => null,
  });
}

const ATTEMPTS = 4;

/** Failures after which looking again shows whether the choice was kept. */
const isUnsettled = (error: unknown) =>
  error instanceof MedplumFailure && error.kind !== "refused" && error.kind !== "integrity";

/** Whether the choice is kept. It is only sure of that once it reads it back. */
async function write(staffId: string, providerId: string): Promise<boolean> {
  const connection = await connectAs("members");
  const current = await readPreference(connection, staffId);
  if (rememberedIn(current) === providerId) return true;
  const tx = new Transaction();
  if (current === null) {
    const draft = { ...toPreference(staffId, providerId), id: undefined };
    tx.create(draft, { identifier: token(IDENTIFIER.preference, staffId) });
  } else {
    tx.update(current, toPreference(staffId, providerId, current));
  }
  try {
    await tx.commit(connection);
    // A record another window made first is left as it was, so a new one is read back.
    return current !== null;
  } catch (error) {
    if (isUnsettled(error)) return false;
    throw error;
  }
}

/** Remembers whose week a staff member opened. */
export async function saveWeekProvider(
  actor: Pick<Actor, "id">,
  providerId: string,
  reader?: FhirReader,
): Promise<SaveOutcome> {
  if (!z.uuid().safeParse(providerId).success) return failed("invalid_command");
  const offer = await answerRead<SaveOutcome>(actor, {
    action: "schedule.week_provider",
    reader,
    assemble: async (fhir) =>
      bookableProviders(await readPractice(fhir)).some(({ id }) => id === providerId)
        ? { ok: true, providerId }
        : failed("provider_unavailable"),
    shows: () => null,
  });
  if (!offer.ok) return offer;
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      // Each try starts from what the one before it lost to.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      if (await write(actor.id, providerId)) return offer;
    }
    return failed("unavailable");
  } catch (error) {
    if (!isOutage(error) && !(error instanceof MedplumFailure)) throw error;
    logFailure("schedule.week_provider", error);
    return failed("unavailable");
  }
}

const readPracticeAs = async <Result extends object>(
  actor: Pick<Actor, "id">,
  action: string,
  project: (practice: Practice) => Result,
  reader?: FhirReader,
): Promise<SchedulingReadOutcome<Result>> =>
  answerRead(actor, {
    action,
    reader,
    assemble: async (fhir) => ({ ok: true, ...project(await readPractice(fhir)) }),
    shows: () => null,
  });

const toChoices = (items: readonly Named[]) => items.map(({ id, name }) => ({ id, name }));

export const readProviderChoices = async (actor: Pick<Actor, "id">, reader?: FhirReader) =>
  readPracticeAs(
    actor,
    "schedule.providers",
    ({ providers }) => ({
      items: toChoices(inNameOrder(providers.filter(({ active }) => active))),
    }),
    reader,
  );

export const readTypeChoices = async (actor: Pick<Actor, "id">, reader?: FhirReader) =>
  readPracticeAs(
    actor,
    "schedule.types",
    ({ types }) => ({ items: toChoices(inOrder(types.filter(({ active }) => active))) }),
    reader,
  );

/** Active visit types a provider offers, for the open-time booking card (no PHI or visit reads). */
export const readProviderTypes = async (
  actor: Pick<Actor, "id">,
  providerId: string,
  reader?: FhirReader,
): Promise<SchedulingReadOutcome<{ readonly types: readonly OpenTimeType[] }>> =>
  readPracticeAs(
    actor,
    "schedule.provider_types",
    ({ providers, types }) => {
      const offered = new Set(providers.find(({ id }) => id === providerId)?.typeIds ?? []);
      return {
        types: inOrder(
          types.filter(({ id, active, archived }) => active && !archived && offered.has(id)),
        ).map(({ id, name, durationMinutes, version }) => ({
          id,
          name,
          durationMinutes,
          version: String(version),
        })),
      };
    },
    reader,
  );
