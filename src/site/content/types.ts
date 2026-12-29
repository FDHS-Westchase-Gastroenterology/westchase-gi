import type { Locale } from "@/domains/practice/site";

/** Localized five-language string map used across patient-site copy. */
export type Bi = Readonly<Record<Locale, string>>;

export type PrepGroupId = "colonoscopy" | "upper" | "capsule" | "sigmoidoscopy" | "diet";
export type PrepListStyle = "bullet" | "steps" | "check" | "avoid";
export type EducationGroup = "procedures" | "conditions";

export interface PrepColumn {
  readonly title: string;
  readonly items: readonly string[];
}

export type DocBlock =
  | { readonly kind: "p"; readonly text: string }
  | { readonly kind: "list"; readonly style: PrepListStyle; readonly items: readonly string[] }
  | { readonly kind: "note"; readonly text: readonly string[] }
  | {
      readonly kind: "schedule";
      readonly columns: readonly PrepColumn[];
      readonly footer?: string;
    }
  | {
      readonly kind: "table";
      readonly head: readonly string[];
      readonly rows: readonly string[][];
    };

export interface DocSection {
  readonly heading?: string;
  readonly blocks: readonly DocBlock[];
}

export interface PrepDoc {
  readonly slug: string;
  readonly group: PrepGroupId;
  readonly title: Bi;
  readonly regimen: Bi;
  readonly summary: Bi;
  readonly sections: Readonly<Record<Locale, readonly DocSection[]>>;
}

export interface PrepGroup {
  readonly id: PrepGroupId;
  readonly title: Bi;
  readonly blurb: Bi;
  readonly docs: readonly PrepDoc[];
}

export interface BlogPost {
  readonly slug: string;
  readonly posted: string;
  readonly title: Bi;
  readonly teaser: Bi;
  readonly body: Bi;
}

export interface EducationTopic {
  readonly slug: string;
  readonly group: EducationGroup;
  readonly relatedDocId?: string;
  readonly sheetOrder?: number;
  readonly sheetLabel?: Bi;
  readonly title: Bi;
  readonly summary: Bi;
  readonly body: Bi;
}

/** Parses Markdown-formatted article prose (`## Heading` + blank-line paragraphs) into sections. */
export function parseMarkdownSections(markdown: string): readonly DocSection[] {
  const sections: { heading?: string; blocks: DocBlock[] }[] = [];
  let current: { heading?: string; blocks: DocBlock[] } | null = null;
  for (const raw of markdown.split("\n\n")) {
    if (raw.startsWith("## ")) {
      current = { heading: raw.slice(3), blocks: [] };
      sections.push(current);
    } else {
      if (current === null) {
        current = { blocks: [] };
        sections.push(current);
      }
      current.blocks.push({ kind: "p", text: raw });
    }
  }
  return sections;
}
