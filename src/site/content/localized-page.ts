import type { Metadata } from "next";

import { locales } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import type { Bi } from "@/domains/practice/types";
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

/** A page for one entry of a content list, found by the `slug` in its address. */
export interface EntryPageProps {
  params: Promise<{ locale: string; slug: string }>;
}

interface Entry {
  readonly slug: string;
  readonly title: Bi;
}

/** `generateStaticParams` for a content list: every entry, in every language. */
export function staticParamsFor(entries: readonly Entry[]) {
  return () => locales.flatMap((locale) => entries.map(({ slug }) => ({ locale, slug })));
}

/** `generateMetadata` for a content list's pages under `base`; an unknown slug has none. */
export function entryMetadataFor<Item extends Entry>(
  base: string,
  find: (slug: string) => Item | undefined,
  description: (entry: Item) => Bi,
) {
  return async ({ params }: Readonly<EntryPageProps>): Promise<Metadata> => {
    const { locale, slug } = await readPage(params);
    const entry = find(slug);
    if (entry === undefined) return {};
    const path = `${base}/${entry.slug}`;
    return pageMetadata(locale, path, entry.title[locale], description(entry)[locale]);
  };
}
