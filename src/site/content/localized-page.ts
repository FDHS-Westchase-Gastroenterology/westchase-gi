import type { Metadata } from "next";

import type { Locale } from "@/domains/practice/site";
import type { Dictionary } from "@/site/localization/dictionaries/en";
import { getDictionary, isLocale } from "@/site/localization/i18n";

import { pageMetadata } from "./metadata";

export interface PageProps {
  params: Promise<{ locale: string }>;
}

/** A page's route parameters, with the locale checked (English when unknown) and its words. */
export async function readPage<Params extends { locale: string }>(params: Promise<Params>) {
  const route = await params;
  const locale: Locale = isLocale(route.locale) ? route.locale : "en";
  return { ...route, locale, dict: getDictionary(locale) };
}

/** `generateMetadata` for a page whose title and description are `dict.meta[key]`. */
export function metadataFor(path: string, key: keyof Dictionary["meta"]) {
  return async ({ params }: Readonly<PageProps>): Promise<Metadata> => {
    const { locale, dict } = await readPage(params);
    return pageMetadata(locale, path, dict.meta[key].title, dict.meta[key].description);
  };
}
