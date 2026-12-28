import { tokenFor } from "@/platform/medplum/clients";
import { MedplumConnection } from "@/platform/medplum/connection";
import { medplumBaseUrl, requiredSetting } from "@/platform/medplum/settings";
import { table } from "@/platform/store/stores";

import { agrees, linesOf } from "./compare";
import type { Finding } from "./compare";
import { findGaps } from "./gaps";
import { importAll, reconcile } from "./import";
import type { Importing } from "./import";
import { rehearseImport } from "./rehearsal";
import { readExport } from "./source";
import type { Source } from "./source";

/* The move as an operator asks for it: look at an export, bring it into the project, compare the
   two. What it prints are counts, former ids and the names of facts, never what a record holds. */

type Tell = (line: string) => void;

/** A step can hold hundreds of records, and nobody waits in front of a screen for it. */
const STEP_DEADLINE_MS = 60_000;

function report(findings: readonly Finding[], tell: Tell): boolean {
  for (const finding of findings) for (const line of linesOf(finding)) tell(line);
  return findings.every((finding) => agrees(finding));
}

async function reach(source: Source, tell: Tell): Promise<Importing> {
  // Receipts carry this name. Under another one, a key from before the move would work twice.
  tell(`environment: ${requiredSetting("APP_ENV")}`);
  const connection = new MedplumConnection({
    baseUrl: medplumBaseUrl(),
    accessToken: await tokenFor("importer"),
    readDeadlineMs: STEP_DEADLINE_MS,
    writeDeadlineMs: STEP_DEADLINE_MS,
    // An import can take longer than one sign-in lasts.
    send: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${await tokenFor("importer")}`);
      return fetch(input, { ...init, headers });
    },
  });
  return { connection, source, totals: table("telemetry"), now: new Date(), tell };
}

/** Reads an export whole, and tries the import in a Medplum inside this process. */
export async function inspectExport(directory: string, tell: Tell): Promise<boolean> {
  const source = readExport(directory);
  tell(`export: ${source.digest}`);
  if (!report(findGaps(source), tell)) return false;
  return report(await rehearseImport(source, new Date(), tell), tell);
}

/** Fills the project, or goes on where an earlier run stopped, and compares the two. */
export async function importExport(directory: string, tell: Tell): Promise<boolean> {
  const source = readExport(directory);
  tell(`export: ${source.digest}`);
  if (!report(findGaps(source), tell)) return false;
  return report(await importAll(await reach(source, tell)), tell);
}

/** Only compares the project with the export it was filled from. */
export async function reconcileExport(directory: string, tell: Tell): Promise<boolean> {
  const source = readExport(directory);
  tell(`export: ${source.digest}`);
  return report(await reconcile(await reach(source, tell)), tell);
}
