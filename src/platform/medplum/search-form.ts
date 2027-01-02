import { digitsOf, nameKey } from "@/platform/text/search-key";

import { extBoolean, extensionOf } from "./fhir";
import type { ContactPoint, Extension, HumanName } from "./fhir";

/* A person's name and number are stored twice when they are written in a way a search would miss:
   once as they were given, and once plainly, so "Garcia" finds "García" and "5550142" finds
   "(813) 555-0142". The second form is there to be found by and is never shown. */

const SEARCH_FORM = extBoolean("search-form", true);

interface Element {
  readonly extension?: Extension[] | undefined;
}

/** The form somebody wrote, among the forms of one name or one kind of contact. */
export const shown = <T extends Element>(forms: readonly T[] | undefined): T | undefined =>
  forms?.find((form) => extensionOf(form, "search-form") === undefined);

export function nameForms(name: string): HumanName[] {
  const key = nameKey(name);
  return [
    { use: "official", text: name },
    ...(key === "" || key === name.toLowerCase()
      ? []
      : [{ text: key, extension: [...SEARCH_FORM] }]),
  ];
}

export function phoneForms(phone: string): ContactPoint[] {
  const digits = digitsOf(phone);
  return [
    { system: "phone", value: phone },
    ...(digits === "" || digits === phone
      ? []
      : [{ system: "phone" as const, value: digits, extension: [...SEARCH_FORM] }]),
  ];
}
