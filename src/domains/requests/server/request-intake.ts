import "server-only";

import type { z } from "zod";

import type { Locale } from "@/domains/practice/site";
import type {
  requestInputSchema,
  staffRequestInputSchema,
} from "@/domains/requests/contract/intake";
import { MedplumFailure } from "@/platform/medplum/failure";
import { extCode } from "@/platform/medplum/fhir";
import type {
  Person,
  QuestionnaireResponse,
  QuestionnaireResponseItem,
  Stored,
} from "@/platform/medplum/fhir";
import { wgi } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";
import { nameForms, phoneForms, shown } from "@/platform/medplum/search-form";
import type { Transaction } from "@/platform/medplum/transaction";
import { authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

import { toTask } from "./request-task";
import type { RequestRecord, StoredRequest } from "./request-task";
import { NEW_WORK } from "./workflow-rules";

/* What a new request leaves behind: who asked (a `Person`), what they wrote, kept exactly as sent
   (a `QuestionnaireResponse` nobody edits), and the work to do about it (a `Task`). A patient
   record is a separate thing that staff link later. */

export const REQUEST_FORM = wgi("Questionnaire/appointment-request");

export type Answers =
  | (z.output<typeof requestInputSchema> & { readonly takenBy: null })
  | (z.output<typeof staffRequestInputSchema> & {
      readonly locale: Locale;
      readonly sourcePath: string;
      /** The staff member who took it by phone or in person. */
      readonly takenBy: Author;
    });

const written = (linkId: string, value: string): QuestionnaireResponseItem => ({
  linkId,
  answer: [{ valueString: value }],
});
const chosen = (linkId: string, code: string): QuestionnaireResponseItem => ({
  linkId,
  answer: [{ valueCoding: { code } }],
});

const originOf = ({ takenBy }: Answers) => (takenBy === null ? "website" : "staff");

const messageOf = ({ message }: Answers): string | null =>
  message === undefined || message === "" ? null : message;

/** The person who asked, as they described themselves. */
const toPerson = ({ name, phone, email }: Answers): Person => ({
  resourceType: "Person",
  active: true,
  name: nameForms(name),
  telecom: [
    ...phoneForms(phone),
    ...(email === "" ? [] : [{ system: "email" as const, value: email }]),
  ],
});

/** What was sent, exactly as it was. */
function toResponse(
  answers: Answers,
  { requester, receivedAt }: { readonly requester: string; readonly receivedAt: string },
): QuestionnaireResponse {
  const message = messageOf(answers);
  return {
    resourceType: "QuestionnaireResponse",
    questionnaire: REQUEST_FORM,
    status: "completed",
    subject: { reference: requester },
    authored: receivedAt,
    ...(answers.takenBy === null ? {} : { author: authorRef(answers.takenBy) }),
    item: [
      chosen("office", answers.location),
      chosen("time-of-day", answers.time),
      ...(message === null ? [] : [written("message", message)]),
      chosen("locale", answers.locale),
      written("source-path", answers.sourcePath),
    ],
    extension: [...extCode("request-origin", originOf(answers))],
  };
}

/** Adds who asked and what they wrote, which nobody edits afterwards. */
export function addAnswers(
  tx: Transaction,
  answers: Answers,
  receivedAt: string,
): Pick<RequestRecord, "answersId" | "origin" | "requesterId"> {
  const requesterId = tx.create({ ...toPerson(answers), id: undefined });
  const response = toResponse(answers, { requester: requesterId, receivedAt });
  return {
    requesterId,
    answersId: tx.create({ ...response, id: undefined }),
    origin: originOf(answers),
  };
}

/** Adds a new request to a command and returns the reference of its Task. */
export function addRequest(tx: Transaction, answers: Answers, now: Date): string {
  const receivedAt = now.toISOString();
  return tx.create({
    ...toTask({
      version: 1,
      work: NEW_WORK,
      decisions: [],
      earlierCalls: [],
      notes: [],
      receivedAt,
      ...addAnswers(tx, answers, receivedAt),
      locale: answers.locale,
      location: answers.location,
      preferredTime: answers.time,
      patientId: null,
      link: null,
      appointmentId: null,
      activity: answers.takenBy === null ? null : { at: receivedAt, by: answers.takenBy },
      heldAt: null,
    }),
    id: undefined,
  });
}

/** Who asked, in their own words. */
export interface Requester {
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
}

export function toRequester(person: Person): Requester {
  const contact = (system: "email" | "phone") =>
    shown(person.telecom?.filter((point) => point.system === system))?.value ?? null;
  return {
    name: shown(person.name)?.text ?? "",
    phone: contact("phone") ?? "",
    email: contact("email"),
  };
}

/** The free-text part of what was sent. */
export function toAnswers(response: QuestionnaireResponse): {
  readonly message: string | null;
  readonly sourcePath: string;
} {
  const answer = (linkId: string) =>
    response.item?.find((item) => item.linkId === linkId)?.answer?.at(0)?.valueString ?? null;
  return { message: answer("message"), sourcePath: answer("source-path") ?? "/" };
}

/** The people behind these requests, by request id. One that is missing is an incident. */
export async function readRequesters(
  reader: FhirReader,
  requests: readonly StoredRequest[],
): Promise<ReadonlyMap<string, Requester>> {
  const people = await reader.many(
    "Person",
    requests.map((request) => request.requesterId),
  );
  return matched(people, requests, (request) => request.requesterId, toRequester);
}

/** What was sent with these requests, by request id. */
export async function readAnswers(
  reader: FhirReader,
  requests: readonly StoredRequest[],
): Promise<ReadonlyMap<string, ReturnType<typeof toAnswers>>> {
  const responses = await reader.many(
    "QuestionnaireResponse",
    requests.map((request) => request.answersId),
  );
  return matched(responses, requests, (request) => request.answersId, toAnswers);
}

function matched<Resource extends Person | QuestionnaireResponse, Value>(
  records: readonly Stored<Resource>[],
  requests: readonly StoredRequest[],
  idOf: (request: StoredRequest) => string,
  read: (record: Resource) => Value,
): ReadonlyMap<string, Value> {
  const byId = new Map(records.map((record) => [record.id, record]));
  return new Map(
    requests.map((request) => {
      const record = byId.get(idOf(request));
      if (record === undefined) throw new MedplumFailure("integrity");
      return [request.id, read(record)];
    }),
  );
}
