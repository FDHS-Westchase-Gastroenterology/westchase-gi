import {
  indexSearchParameterBundle,
  indexStructureDefinitionBundle,
  isResource,
} from "@medplum/core";
import { readJson, SEARCH_PARAMETER_BUNDLE_FILES } from "@medplum/definitions";
import type { Bundle, SearchParameter } from "@medplum/fhirtypes";

/* The FHIR R4 and Medplum definitions the pinned server loads at start. The validator and the
   search matcher of @medplum/core read them from one table for the whole process. */

const STRUCTURES = [
  "fhir/r4/profiles-types.json",
  "fhir/r4/profiles-resources.json",
  "fhir/r4/profiles-medplum.json",
] as const;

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
