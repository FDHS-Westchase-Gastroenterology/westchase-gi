import rawPreps from "./data/preps.json";
import type {
  DocBlock,
  DocSection,
  PrepColumn,
  PrepDoc,
  PrepGroup,
  PrepGroupId,
  PrepListStyle,
} from "./types";

const GROUP_IDS: readonly PrepGroupId[] = [
  "colonoscopy",
  "upper",
  "capsule",
  "sigmoidoscopy",
  "diet",
];
const LIST_STYLES: readonly PrepListStyle[] = ["bullet", "steps", "check", "avoid"];

const asGroupId = (value: string): PrepGroupId => {
  const found = GROUP_IDS.find((id) => id === value);
  if (found === undefined) throw new Error(`Unknown prep group: ${value}`);
  return found;
};
const asListStyle = (value: string): PrepListStyle => {
  const found = LIST_STYLES.find((style) => style === value);
  if (found === undefined) throw new Error(`Unknown prep list style: ${value}`);
  return found;
};

interface RawBlockObject {
  readonly list?: string;
  readonly items?: readonly string[];
  readonly note?: readonly string[];
  readonly schedule?: readonly PrepColumn[];
  readonly footer?: string;
  readonly table?: readonly string[][];
}

interface RawSection {
  readonly h?: string;
  readonly b: readonly (string | RawBlockObject)[];
}

const sharedMap = new Map<string, RawSection>(Object.entries(rawPreps.shared));

function decodeBlock(block: string | RawBlockObject): DocBlock {
  if (typeof block === "string") return { kind: "p", text: block };
  if (block.list !== undefined && block.items !== undefined) {
    return { kind: "list", style: asListStyle(block.list), items: block.items };
  }
  if (block.note !== undefined) return { kind: "note", text: block.note };
  if (block.schedule !== undefined) {
    return block.footer !== undefined
      ? { kind: "schedule", columns: block.schedule, footer: block.footer }
      : { kind: "schedule", columns: block.schedule };
  }
  const table = block.table ?? [[]];
  return { kind: "table", head: table[0], rows: table.slice(1) };
}

function decodeSection(entry: string | RawSection): DocSection {
  const section = typeof entry === "string" ? sharedMap.get(entry) : entry;
  if (section === undefined) {
    throw new Error(`Unknown shared prep section: ${typeof entry === "string" ? entry : "inline"}`);
  }
  const blocks = section.b.map(decodeBlock);
  return section.h !== undefined ? { heading: section.h, blocks } : { blocks };
}

export const prepDocs: readonly PrepDoc[] = rawPreps.docs.map((doc) => ({
  slug: doc.slug,
  group: asGroupId(doc.group),
  title: doc.title,
  regimen: doc.regimen,
  summary: doc.summary,
  sections: {
    en: doc.sections.en.map(decodeSection),
    es: doc.sections.es.map(decodeSection),
    vi: doc.sections.vi.map(decodeSection),
    ko: doc.sections.ko.map(decodeSection),
    ar: doc.sections.ar.map(decodeSection),
  },
}));

export const prepGroups: readonly PrepGroup[] = rawPreps.groups.map((g) => {
  const id = asGroupId(g.id);
  return { ...g, id, docs: prepDocs.filter((d) => d.group === id) };
});

export const getPrep = (slug: string): PrepDoc | undefined => prepDocs.find((d) => d.slug === slug);
