import {
  badRequest,
  indexSearchParameterBundle,
  indexStructureDefinitionBundle,
  isResource,
  isResourceType,
  OperationOutcomeError,
} from "@medplum/core";
import { getDataDir, readJson, SEARCH_PARAMETER_BUNDLE_FILES } from "@medplum/definitions";
import type {
  Bundle,
  Extension,
  Resource,
  SearchParameter,
  StructureDefinition,
} from "@medplum/fhirtypes";

import { extensionUrl, FHIR_BASE, IDENTIFIER } from "@/platform/medplum/names";

import { readExtensions, readProfiles, readTerminology, toProfile } from "../operator/definitions";
import type { ExtensionRule } from "../operator/definitions";

/* The FHIR R4 and Medplum definitions the pinned server loads at start. The validator and the
   search matcher of @medplum/core read them from one table for the whole process. */

const STRUCTURES = [
  "fhir/r4/profiles-types.json",
  "fhir/r4/profiles-resources.json",
  "fhir/r4/profiles-medplum.json",
] as const;

/** The portable preview router needs exactly the same definitions on disk. */
export const definitionFiles = () => ({
  root: getDataDir(),
  files: [...STRUCTURES, ...SEARCH_PARAMETER_BUNDLE_FILES],
});

function bundle(file: string): Bundle {
  const contents: unknown = readJson(file);
  if (!isResource<Bundle>(contents, "Bundle")) throw new TypeError(`${file} is not a bundle`);
  return contents;
}

const isParameters = (contents: Bundle): contents is Bundle<SearchParameter> =>
  contents.entry?.every(({ resource }) => isResource(resource, "SearchParameter")) === true;

let loaded = false;

export function loadDefinitions(): void {
  if (loaded) return;
  loaded = true;
  for (const file of STRUCTURES) indexStructureDefinitionBundle(bundle(file));
  for (const file of SEARCH_PARAMETER_BUNDLE_FILES) {
    const parameters = bundle(file);
    if (isParameters(parameters)) indexSearchParameterBundle(parameters);
  }
}

let profiles: ReadonlyMap<string, StructureDefinition> | null = null;

/** The practice's own profile of a type, to which the project holds every record of it. */
export function profileOf(type: Resource["resourceType"]): StructureDefinition | undefined {
  profiles ??= new Map(readProfiles().map((rule) => [rule.type, toProfile(rule)]));
  return profiles.get(type);
}

const wrong = (what: string) =>
  new OperationOutcomeError(badRequest(`${what} is not in medplum/definitions`));

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const isExtension = (value: unknown): value is Extension =>
  isObject(value) && typeof value.url === "string";

const holds = (extension: Extension, kind: string): boolean =>
  `value${kind[0].toUpperCase()}${kind.slice(1)}` in extension;

const OURS = `${FHIR_BASE}/`;

interface Vocabulary {
  readonly extensions: ReadonlyMap<string, ExtensionRule>;
  /** The codes of each system, or null for one whose codes are listed in the code. */
  readonly systems: ReadonlyMap<string, ReadonlySet<string> | null>;
}
let vocabulary: Vocabulary | null = null;

function words(): Vocabulary {
  vocabulary ??= {
    extensions: new Map(readExtensions().map((rule) => [extensionUrl(rule.name), rule])),
    systems: new Map([
      ...readTerminology().map(
        ({ system, complete, codes }) =>
          [`${OURS}${system}`, complete ? new Set(Object.keys(codes)) : null] as const,
      ),
      ...Object.values(IDENTIFIER).map((system) => [system, null] as const),
    ]),
  };
  return vocabulary;
}

function checkExtension(extension: Extension, type: string): void {
  const { url } = extension;
  if (!url.startsWith(OURS)) return;
  const rule = words().extensions.get(url);
  if (rule === undefined) throw wrong(url);
  const { on, value, parts } = rule;
  const fits =
    (on.includes(type) || on.some((place) => !isResourceType(place))) &&
    (value === undefined || holds(extension, value)) &&
    (extension.extension ?? []).every((part) =>
      Object.entries(parts ?? {}).some(
        ([name, kind]) => part.url === extensionUrl(name) && holds(part, kind),
      ),
    );
  if (!fits) throw wrong(`${url} on ${type} with this value`);
}

/**
 * Refuses a word of this practice's own that nobody defined: an extension, a system or a code. The
 * pinned server would take it without a remark, so this is where a missing definition shows.
 */
export function checkVocabulary(resource: Resource): void {
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
    } else if (isObject(value)) {
      const { extension, system, code } = value;
      // The parts of an extension are checked together with it.
      if (Array.isArray(extension) && !("url" in value)) {
        for (const entry of extension.filter((part) => isExtension(part))) {
          checkExtension(entry, resource.resourceType);
        }
      }
      if (typeof system === "string" && system.startsWith(OURS)) {
        const codes = words().systems.get(system);
        const isKnown =
          codes !== undefined && (codes === null || (typeof code === "string" && codes.has(code)));
        if (!isKnown) throw wrong(`${system}|${String(code)}`);
      }
      for (const entry of Object.values(value)) visit(entry);
    }
  };
  visit(resource);
}
