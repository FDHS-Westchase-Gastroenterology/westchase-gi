import rawEducation from "./data/education.json";
import type { EducationGroup, EducationTopic } from "./types";

const parseGroup = (value: string): EducationGroup =>
  value === "procedures" ? "procedures" : "conditions";

export const educationTopics: readonly EducationTopic[] = rawEducation.map((topic) => ({
  ...topic,
  group: parseGroup(topic.group),
}));

export const educationByGroup = {
  procedures: educationTopics
    .filter((t) => t.group === "procedures")
    .toSorted((a, b) => a.title.en.localeCompare(b.title.en)),
  conditions: educationTopics
    .filter((t) => t.group === "conditions")
    .toSorted((a, b) => a.title.en.localeCompare(b.title.en)),
};

export const getTopic = (slug: string): EducationTopic | undefined =>
  educationTopics.find((t) => t.slug === slug);

/** Disease-information sheets ordered to match the practice's published list. */
export const diseaseSheetTopics: readonly EducationTopic[] = educationTopics
  .filter((t) => t.relatedDocId !== undefined && t.sheetOrder !== undefined)
  .toSorted((a, b) => (a.sheetOrder ?? 0) - (b.sheetOrder ?? 0));
