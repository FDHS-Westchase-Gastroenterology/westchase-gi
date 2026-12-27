import type { MetadataRoute } from "next";

import { site } from "@/domains/practice/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/preview/", "/admin/"] },
    sitemap: `${site.url}/sitemap.xml`,
  };
}
