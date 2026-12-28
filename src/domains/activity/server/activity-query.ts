import "server-only";

import type {
  ActivityCursor,
  ActivityFilters,
  ActivityRow,
} from "@/domains/activity/contract/activity-contracts";
import { asJsonString } from "@/platform/json";
import { SYSTEM } from "@/platform/medplum/names";
import { allOf, anyOf, literal, oneOf, token } from "@/platform/medplum/search";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import { nameKey, startsWords } from "@/platform/text/search-key";
import { dayEnd, dayStart } from "@/platform/time/practice-clock";

import type { Names } from "./activity-rows";
import { fromAuditEvent } from "./business-event";
import type { BusinessEvent } from "./business-event";
import { categoryOf, codesFor, SIGN_IN, wordsFor } from "./listed-actions";

/* What a reader asks of the log, as a search of the audit events themselves. Every word typed is
   turned into the records it names, because an event names nobody. */

export interface Viewer {
  readonly id: string;
  readonly role: string;
}

/** More words than this is not a search somebody typed. */
export const MOST_WORDS = 8;
/** A word that starts more names than this is looked for in the rows instead. */
const MOST_PEOPLE = 300;

/** Text as the log's search compares it: an address is the words around its marks. */
const searchKey = (text: string) => nameKey(text.replaceAll(/[@._+]/gu, " "));

export const wordsIn = (query: string | undefined): readonly string[] =>
  [...new Set(searchKey(query ?? "").split(" "))].filter((word) => word !== "");

const actionCodes = (codes: readonly string[]) =>
  oneOf(
    "subtype",
    codes.map((code) => token(SYSTEM.action, code)),
  );

/** Nobody but an administrator sees when a colleague signed in. */
const visibleTo = ({ id, role }: Viewer, codes: readonly string[]): string => {
  if (role === "admin" || !codes.includes(SIGN_IN)) return actionCodes(codes);
  const others = codes.filter((code) => code !== SIGN_IN);
  const own = allOf([actionCodes([SIGN_IN]), oneOf("agent", [`Practitioner/${id}`])]);
  return others.length === 0 ? own : anyOf([actionCodes(others), own]);
};

const BUSINESS: SearchParams = {
  type: token(SYSTEM.audit, "business"),
  // The event's id settles which of two changes in the same instant comes first.
  _sort: "-date,-_id",
};

/** Everything this person may see, or null when the filters leave nothing they could. */
export function searchFor(
  viewer: Viewer,
  filters: Pick<
    ActivityFilters,
    "appointmentActions" | "categories" | "from" | "providerId" | "to"
  >,
): SearchParams | null {
  const { providerId, from, to } = filters;
  const codes = codesFor(viewer.role === "admin", filters).filter((code) => {
    const category = categoryOf(code);
    // Only visits and hours have a provider.
    return providerId === undefined || category === "appointments" || category === "schedule";
  });
  if (codes.length === 0) return null;
  const dates = [
    ...(from === undefined ? [] : [`ge${new Date(dayStart(from)).toISOString()}`]),
    ...(to === undefined ? [] : [`lt${new Date(dayEnd(to)).toISOString()}`]),
  ];
  return {
    ...BUSINESS,
    _filter: visibleTo(viewer, codes),
    ...(dates.length === 0 ? {} : { date: dates }),
    ...(providerId === undefined ? {} : { entity: `Practitioner/${providerId}` }),
  };
}

const listOf = (value: SearchParams[string] | undefined): readonly string[] =>
  value === undefined ? [] : typeof value === "string" ? [value] : value;

/** A search narrowed by more conditions, each of which must hold. */
export const narrowed = (search: SearchParams, conditions: readonly string[]): SearchParams => ({
  ...search,
  _filter: [...listOf(search._filter), ...conditions],
});

/** The same search from where the last page ended. */
export const upTo = (search: SearchParams, cursor: ActivityCursor): SearchParams =>
  cursor === null
    ? search
    : {
        ...search,
        date: [...listOf(search.date), `le${new Date(cursor.occurredAt).toISOString()}`],
      };

/** Whether an event belongs after the place a page starts from. */
export function isAfter(
  { occurredAt, id }: Pick<BusinessEvent, "id" | "occurredAt">,
  cursor: ActivityCursor,
): boolean {
  if (cursor === null) return true;
  const difference = Date.parse(occurredAt) - Date.parse(cursor.occurredAt);
  return difference < 0 || (difference === 0 && id < cursor.id);
}

const named = <T extends { readonly name: string }>(items: readonly T[], word: string) =>
  items.filter(({ name }) => startsWords(searchKey(name), [word]));

/** The ids of the people whose name has a word that starts like this; null when it is too many. */
async function peopleNamed(
  reader: FhirReader,
  resourceType: "Patient" | "Person",
  word: string,
): Promise<readonly string[] | null> {
  const found = await reader.first(
    resourceType,
    { "name:contains": literal(word), _fields: "name" },
    MOST_PEOPLE + 1,
  );
  if (found.length > MOST_PEOPLE) return null;
  return found
    .filter(({ name = [] }) => name.some(({ text = "" }) => startsWords(searchKey(text), [word])))
    .map(({ id }) => id);
}

/** The requests of these patients and of these people who asked; null when they are too many. */
async function requestsOf(
  reader: FhirReader,
  patientIds: readonly string[],
  personIds: readonly string[],
): Promise<readonly string[] | null> {
  const listed = (type: string, ids: readonly string[]) =>
    ids.map((id) => `${type}/${id}`).join(",");
  const answers =
    personIds.length === 0
      ? []
      : await reader.first(
          "QuestionnaireResponse",
          { subject: listed("Person", personIds), _fields: "subject" },
          MOST_PEOPLE + 1,
        );
  if (answers.length > MOST_PEOPLE) return null;
  const searches: SearchParams[] = [
    ...(patientIds.length === 0 ? [] : [{ patient: listed("Patient", patientIds) }]),
    ...(answers.length === 0
      ? []
      : [
          {
            focus: listed(
              "QuestionnaireResponse",
              answers.map(({ id }) => id),
            ),
          },
        ]),
  ];
  const tasks = await Promise.all(
    searches.map(async (search) =>
      reader.first("Task", { ...search, _fields: "status" }, MOST_PEOPLE + 1),
    ),
  );
  return tasks.some((found) => found.length > MOST_PEOPLE)
    ? null
    : tasks.flatMap((found) => found.map(({ id }) => id));
}

/** The changes to an address that hears about new requests, which only its own id names. */
async function recipientEvents(
  reader: FhirReader,
  { recipients }: Names,
  codes: readonly string[],
  word: string,
): Promise<readonly string[]> {
  const ids = new Set(
    recipients.filter(({ email }) => startsWords(searchKey(email), [word])).map(({ id }) => id),
  );
  const changes = codes.filter((code) => code.startsWith("recipients."));
  if (ids.size === 0 || changes.length === 0) return [];
  const { matches } = await reader.all("AuditEvent", {
    type: token(SYSTEM.audit, "business"),
    _filter: actionCodes(changes),
  });
  return matches
    .filter((event) => ids.has(asJsonString(fromAuditEvent(event).details.recipient_id) ?? ""))
    .map(({ id }) => id);
}

/**
 * One word of a search as a condition on the events: what was done, who did it, or what it was
 * about. Null when the word names too many people to list, and is left to the rows' own words.
 */
async function conditionFor(
  reader: FhirReader,
  names: Names,
  codes: readonly string[],
  word: string,
): Promise<string | null> {
  const [patientIds, personIds, recipientIds] = await Promise.all([
    peopleNamed(reader, "Patient", word),
    peopleNamed(reader, "Person", word),
    recipientEvents(reader, names, codes, word),
  ]);
  if (patientIds === null || personIds === null) return null;
  const requestIds = await requestsOf(reader, patientIds, personIds);
  if (requestIds === null) return null;

  const { practice, staff } = names;
  const actions = codes.filter((code) => startsWords(searchKey(wordsFor(code)), [word]));
  const colleagues = [...staff.emails].map(([id, email]) => ({
    id,
    email,
    name: staff.names.get(email) ?? "",
  }));
  const actors = colleagues.filter(({ email, name }) =>
    startsWords(searchKey(`${name} ${email}`), [word]),
  );
  const refs = (type: string, ids: readonly string[]) => ids.map((id) => `${type}/${id}`);
  const about = [
    ...refs(
      "Practitioner",
      [...named(colleagues, word), ...named(practice.providers, word)].map(({ id }) => id),
    ),
    ...refs(
      "Location",
      named(practice.offices, word).map(({ id }) => id),
    ),
    ...refs(
      "HealthcareService",
      named(practice.types, word).flatMap(({ services }) =>
        [...services.values()].map(({ id }) => id),
      ),
    ),
    ...refs("Patient", patientIds),
    ...refs("Task", requestIds),
  ];
  const conditions = [
    ...(actions.length === 0 ? [] : [actionCodes(actions)]),
    ...(actors.length === 0
      ? []
      : [
          oneOf(
            "agent",
            refs(
              "Practitioner",
              actors.map(({ id }) => id),
            ),
          ),
        ]),
    ...(about.length === 0 ? [] : [oneOf("entity", [...new Set(about)])]),
    ...(recipientIds.length === 0 ? [] : [oneOf("_id", recipientIds)]),
  ];
  // A word that names nothing still asks for something: an event that cannot be.
  return conditions.length === 0 ? oneOf("_id", [NOTHING]) : anyOf(conditions);
}

const NOTHING = "00000000-0000-0000-0000-000000000000";

export interface WordSearch {
  readonly conditions: readonly string[];
  /** Whether some word was too common to look up, so only the rows can tell. */
  readonly isPartial: boolean;
}

export async function conditionsFor(
  reader: FhirReader,
  viewer: Viewer,
  names: Names,
  words: readonly string[],
): Promise<WordSearch> {
  const codes = codesFor(viewer.role === "admin", {});
  const found = await Promise.all(
    words.map(async (word) => conditionFor(reader, names, codes, word)),
  );
  const conditions = found.filter((condition) => condition !== null);
  return { conditions, isPartial: conditions.length < found.length };
}

/** Whether every word typed starts a word of what a row says. */
export function rowHas(
  row: ActivityRow,
  { action, undid }: BusinessEvent,
  words: readonly string[],
): boolean {
  if (words.length === 0) return true;
  const said = [
    wordsFor(action),
    undid === null ? null : wordsFor(undid),
    row.actorName,
    row.actorEmail,
    row.patientName,
    row.requestName,
    row.providerName,
    row.priorProviderName,
    row.locationName,
    row.appointmentTypeName,
    row.subjectStaffName,
    row.recipientEmail,
  ];
  return startsWords(searchKey(said.filter((text) => text !== null).join(" ")), words);
}
