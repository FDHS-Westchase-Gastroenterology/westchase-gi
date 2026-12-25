// Blog posts and patient-education topics write their bodies with these two.

import type { Bi, ContentSection } from "@/domains/practice/types";

interface Heading {
  readonly heading: Bi;
}

/** A heading, which starts a new section. */
export function heading(text: Bi): Heading {
  return { heading: text };
}

/** A body in reading order: each paragraph belongs to the heading above it, and the ones
 *  before the first heading are the lead. */
export function article(...parts: readonly (Bi | Heading)[]): ContentSection[] {
  const sections: ContentSection[] = [];
  for (const part of parts) {
    const open = sections.at(-1);
    if ("heading" in part) sections.push({ heading: part.heading, paragraphs: [] });
    else if (open) open.paragraphs.push(part);
    else sections.push({ paragraphs: [part] });
  }
  return sections;
}
