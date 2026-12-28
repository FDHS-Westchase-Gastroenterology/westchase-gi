import type { Json, JsonObject } from "@/platform/json";
import { asJsonObject, jsonSchema } from "@/platform/json";
import type { Resource, Stored } from "@/platform/medplum/fhir";
import { extensionUrl } from "@/platform/medplum/names";
import { Transaction } from "@/platform/medplum/transaction";

import { compare } from "../compare";
import type { Finding } from "../compare";
import type { Move, Unit } from "../engine";

/* Records nobody changes once they are there: what a unit of the move would write today must be
   what the project holds, word for word. */

type NameOf = (resource: Resource) => string | null;

/** Every reference to one of these records by the record's own name, because its id differs from
 * one move to the next. */
const inNames = (resource: Resource, names: ReadonlyMap<string, string>): JsonObject => {
  const text = JSON.stringify(resource).replaceAll(
    /"(?:urn:uuid:|[A-Z][A-Za-z]+\/)[\w-]+"/gu,
    (reference) => {
      const name = names.get(reference.slice(1, -1));
      return name === undefined ? reference : JSON.stringify(name);
    },
  );
  return asJsonObject(jsonSchema.parse(JSON.parse(text))) ?? {};
};

/** What a record says, without what only its writing gave it. The server keeps no empty lists. */
function factsOf(resource: Resource, names: ReadonlyMap<string, string>): JsonObject {
  const { id: _id, meta: _meta, extension = [], ...facts } = inNames(resource, names);
  const own = Array.isArray(extension) ? extension : [];
  return {
    ...Object.fromEntries(
      Object.entries(facts).filter(([, fact]) => !Array.isArray(fact) || fact.length > 0),
    ),
    extension: own.filter((item: Json) => asJsonObject(item)?.url !== extensionUrl("change")),
  };
}

export async function compareWritten(
  subject: string,
  { unit, move, nameOf }: { readonly unit: Unit; readonly move: Move; readonly nameOf: NameOf },
  stored: readonly Stored<Resource>[],
): Promise<Finding> {
  const drafts: { readonly name: string; readonly facts: JsonObject }[] = [];
  for (const step of await unit.steps(move)) {
    const tx = new Transaction();
    // These steps only write down what is known, one like the other.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await step(tx);
    const entries = (tx.bundle().entry ?? []).flatMap(({ fullUrl = "", resource }) => {
      const name = resource === undefined ? null : nameOf(resource);
      return resource === undefined || name === null ? [] : [{ fullUrl, resource, name }];
    });
    const names = new Map(entries.map(({ fullUrl, name }) => [fullUrl, name]));
    drafts.push(
      ...entries.map(({ resource, name }) => ({ name, facts: factsOf(resource, names) })),
    );
  }
  const named = stored.flatMap((resource) => {
    const name = nameOf(resource);
    return name === null ? [] : [{ resource, name }];
  });
  const names = new Map(
    named.map(({ resource, name }) => [`${resource.resourceType}/${resource.id}`, name]),
  );
  return compare(
    subject,
    drafts.map(({ name, facts }) => ({ former: name, id: name, facts })),
    new Map(named.map(({ resource, name }) => [name, factsOf(resource, names)])),
  );
}
