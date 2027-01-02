import { isLocale } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";

import ar from "./dictionaries/ar.json";
import en from "./dictionaries/en.json";
import es from "./dictionaries/es.json";
import ko from "./dictionaries/ko.json";
import vi from "./dictionaries/vi.json";

export type Dictionary = typeof en;

const dictionaries = { en, es, vi, ko, ar } as const satisfies Record<Locale, Dictionary>;

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale];
}

export { isLocale };

/** The language a component speaks, and its words. */
export interface LocaleProps {
  readonly locale: Locale;
  readonly dict: Dictionary;
}
