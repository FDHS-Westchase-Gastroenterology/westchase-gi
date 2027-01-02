import rawProviders from "./data/providers.json";
import type { Bi } from "./types";

interface ImageAsset {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

export type ProfileSection =
  | {
      readonly kind: "timeline";
      readonly heading: Bi;
      readonly entries: readonly { readonly title: Bi; readonly detail: Bi }[];
    }
  | {
      readonly kind: "list";
      readonly heading: Bi;
      readonly lead?: Bi;
      readonly items: readonly Bi[];
    }
  | { readonly kind: "paragraphs"; readonly heading: Bi; readonly text: readonly Bi[] };

export interface PhysicianProfileData {
  readonly id: string;
  readonly name: string;
  readonly credentials: string;
  readonly role: Bi;
  readonly experience: Bi;
  readonly boardCertified: readonly Bi[];
  readonly languagesSpoken: Bi;
  readonly headshot: ImageAsset;
  readonly alt: Bi;
  readonly card: ImageAsset;
  readonly intro: readonly Bi[];
  readonly sections: readonly ProfileSection[];
  readonly quote?: Bi | null;
}

function parseSection(
  raw: (typeof rawProviders.physicians)[number]["sections"][number],
): ProfileSection {
  if (raw.kind === "timeline" && "entries" in raw && raw.entries !== undefined) {
    return { kind: "timeline", heading: raw.heading, entries: raw.entries };
  }
  if (raw.kind === "list" && "items" in raw && raw.items !== undefined) {
    return {
      kind: "list",
      heading: raw.heading,
      ...("lead" in raw ? { lead: raw.lead } : {}),
      items: raw.items,
    };
  }
  return {
    kind: "paragraphs",
    heading: raw.heading,
    text: "text" in raw && raw.text !== undefined ? raw.text : [],
  };
}

export const physicianProfiles: readonly PhysicianProfileData[] = rawProviders.physicians.map(
  (doc) => ({ ...doc, sections: doc.sections.map(parseSection) }),
);
export const nursePractitionerProfiles = rawProviders.nursePractitioners;
export const infusionNurseProfile = rawProviders.infusionNurse;
export const teamPhoto = rawProviders.team;
