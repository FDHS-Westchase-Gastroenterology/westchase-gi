import type { MetadataRoute } from "next";

import { SITEMAP_PATHS } from "@/domains/practice/manifest";
import { site, localePath, locales } from "@/domains/practice/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  const localized = SITEMAP_PATHS.flatMap((path) =>
    locales.map((locale) => ({
      url: `${site.url}${localePath(locale, path)}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: path === "/" ? 1 : 0.7,
      alternates: {
        languages: Object.fromEntries(locales.map((l) => [l, `${site.url}${localePath(l, path)}`])),
      },
    })),
  );
  return [
    ...localized,
    // The master-QR review hub: one locale-neutral URL (language switches inline).
    {
      url: `${site.url}/review`,
      lastModified,
      changeFrequency: "yearly" as const,
      priority: 0.5,
    },
  ];
}
