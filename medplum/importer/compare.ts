import type { Json, JsonObject } from "@/platform/json";

import { canonicalJson } from "../operator/definitions";

/* What the export says against what the project says, one kind of record at a time. A finding
   names records by their ids and the facts that differ by their names, never by what they hold. */

export interface Finding {
  readonly subject: string;
  /** How many the export has, and how many the project has. */
  readonly expected: number;
  readonly found: number;
  /** Former ids of what is not there. */
  readonly missing: readonly string[];
  /** Ids of what the export knows nothing of. */
  readonly unexpected: readonly string[];
  /** Former ids of what says something else, with the names of the facts that differ. */
  readonly different: readonly string[];
}

/** What the export says about one record: the id it had, and the one it should have now. */
export interface Expected {
  readonly former: string;
  readonly id: string | null;
  readonly facts: JsonObject;
}

const sameFact = (a: Json | undefined, b: Json | undefined) =>
  canonicalJson(a ?? null) === canonicalJson(b ?? null);

export function compare(
  subject: string,
  expected: readonly Expected[],
  found: ReadonlyMap<string, JsonObject>,
): Finding {
  const known = new Set(expected.flatMap(({ id }) => id ?? []));
  const pairs = expected.map(({ former, id, facts }) => ({
    former,
    facts,
    now: found.get(id ?? ""),
  }));
  return {
    subject,
    expected: expected.length,
    found: found.size,
    missing: pairs.filter(({ now }) => now === undefined).map(({ former }) => former),
    unexpected: [...found.keys()].filter((id) => !known.has(id)),
    different: pairs.flatMap(({ former, facts, now }) => {
      if (now === undefined) return [];
      const names = [...new Set([...Object.keys(facts), ...Object.keys(now)])]
        .filter((name) => !sameFact(facts[name], now[name]))
        .toSorted((a, b) => a.localeCompare(b));
      return names.length === 0 ? [] : [`${former} (${names.join(", ")})`];
    }),
  };
}

/** A finding about something that must not be there at all. */
export const none = (subject: string, offenders: readonly string[]): Finding => ({
  subject,
  expected: 0,
  found: offenders.length,
  missing: [],
  unexpected: offenders,
  different: [],
});

export const agrees = ({ missing, unexpected, different }: Finding) =>
  missing.length + unexpected.length + different.length === 0;

/** A finding in lines for a report that is kept: counts, ids and the names of facts. */
export const linesOf = ({
  subject,
  expected,
  found,
  missing,
  unexpected,
  different,
}: Finding): readonly string[] => [
  `${subject}: ${found} of ${expected}`,
  ...missing.map((id) => `  missing: ${id}`),
  ...unexpected.map((id) => `  unexpected: ${id}`),
  ...different.map((what) => `  differs: ${what}`),
];

/** Records by id, in the words both sides are compared in. */
export const byId = <Item extends { readonly id: string }>(
  items: readonly Item[],
  facts: (item: Item) => JsonObject,
): ReadonlyMap<string, JsonObject> => new Map(items.map((item) => [item.id, facts(item)]));

/** Lists of the same things in the same order, whatever order they were read in. */
export const inOneOrder = (items: readonly Json[]): Json =>
  items.map((item) => canonicalJson(item)).toSorted((a, b) => (a < b ? -1 : 1));
