// The blocks a preparation sheet is written with, and the sections that
// Several sheets share. A "flavor" is one of the wording sets in common.ts:
// The shared sections keep each document's section tree consistent while
// Letting every locale carry its own source wording.

import type { EN } from "./common";
import type { PrepBlock, PrepSection } from "./types";

type DeepReadonly<T> = T extends (...args: never[]) => void
  ? T
  : T extends (infer E)[]
    ? readonly DeepReadonly<E>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** Flavor is an immutable bilingual copy table (English is the source of truth). */
export type Flavor = DeepReadonly<typeof EN>;

/** A paragraph. */
export function p(text: string): PrepBlock {
  return { kind: "p", text };
}

/** The amber panel: the handout's boxed or starred warning, one line per paragraph. */
export function note(...text: readonly string[]): PrepBlock {
  return { kind: "note", text };
}

/** A plain bulleted list. */
export function bullets(...items: readonly string[]): PrepBlock {
  return { kind: "list", style: "bullet", items };
}

/** A numbered list. */
export function steps(...items: readonly string[]): PrepBlock {
  return { kind: "list", style: "steps", items };
}

/** A list of things to do or to have. */
export function checks(...items: readonly string[]): PrepBlock {
  return { kind: "list", style: "check", items };
}

/** A list of things to stay away from. */
export function avoids(...items: readonly string[]): PrepBlock {
  return { kind: "list", style: "avoid", items };
}

/** The dosing table: one column per regimen, and the line printed under it. */
export function schedule(
  columns: readonly { readonly title: string; readonly items: readonly string[] }[],
  footer: string,
): PrepBlock {
  return { kind: "schedule", columns, footer };
}

/** A table: its column headings, then its rows. */
export function table(head: readonly string[], rows: readonly string[][]): PrepBlock {
  return { kind: "table", head, rows };
}

/** Blocks under a heading. */
export function section(heading: string, blocks: readonly PrepBlock[]): PrepSection {
  return { heading, blocks };
}

/** What to bring, the reminders (companion, rest, diabetic, medication), and the boxed
 *  follow-up note: on every sheet but the capsule study and the diet guidelines. */
export function standardSections(
  f: Flavor,
  opts: Readonly<{ fiber: boolean; companion?: string }>,
): PrepSection[] {
  return [
    section(f.bringHeading, [steps(...f.bringItems), p(f.jewelryClothes)]),
    section(f.remindersHeading, [
      p(opts.companion ?? f.companion),
      p(f.rest),
      p(f.diabeticIntro),
      bullets(...f.diabeticItems),
      bullets(
        f.anticoagulants,
        f.nsaids,
        f.aspirin,
        f.dietPills,
        f.glp1,
        ...(opts.fiber ? [f.fiber] : []),
      ),
    ]),
    { blocks: [note(f.followUp)] },
  ];
}

/** A colonoscopy sheet, top to bottom. The sheets differ in the prep they name and in its
 *  regimen: what the patient takes, and when, on the day before. */
export function colonoscopySheet(
  f: Flavor,
  prep: string,
  regimen: readonly PrepBlock[],
): PrepSection[] {
  return [
    { blocks: [p(f.readCarefully), p(f.appointmentLine), note(f.dayOfNpo)] },
    ...standardSections(f, { fiber: true }),
    section(f.dayBeforeHeading, [
      p(f.noSolids),
      p(f.drinkHourly(prep)),
      ...regimen,
      p(f.hydrate(prep)),
    ]),
    section(f.avoidHeading, [avoids(...f.avoidItems)]),
    section(f.liquidsHeading, [checks(...f.liquidsItems)]),
  ];
}
