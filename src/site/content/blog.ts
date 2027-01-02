import type { Locale } from "@/domains/practice/site";

import rawBlog from "./data/blog.json";
import type { BlogPost } from "./types";

export const blogPosts: readonly BlogPost[] = rawBlog.toSorted((a, b) =>
  a.posted < b.posted ? 1 : -1,
);

export const getPost = (slug: string): BlogPost | undefined =>
  blogPosts.find((post) => post.slug === slug);

const dateOpts = {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
} as const;
const postedFormat = {
  en: new Intl.DateTimeFormat("en-US", dateOpts),
  es: new Intl.DateTimeFormat("es-US", dateOpts),
  vi: new Intl.DateTimeFormat("vi-VN", dateOpts),
  ko: new Intl.DateTimeFormat("ko-KR", dateOpts),
  ar: new Intl.DateTimeFormat("ar-u-nu-latn", dateOpts),
} as const satisfies Record<Locale, Intl.DateTimeFormat>;

export function formatPosted(iso: string, locale: Locale): string {
  const [y, m, d] = iso.split("-").map(Number);
  return postedFormat[locale].format(new Date(Date.UTC(y, m - 1, d)));
}
