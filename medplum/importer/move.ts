import { tokenFor } from "@/platform/medplum/clients";
import { MedplumConnection } from "@/platform/medplum/connection";
import { isStored } from "@/platform/medplum/fhir";
import { medplumBaseUrl, requiredSetting } from "@/platform/medplum/settings";
import { memoryTable } from "@/platform/store/memory-table";
import { table } from "@/platform/store/stores";

import { LocalMedplum } from "../local/server";
import { readPolicies } from "../operator/definitions";
import { seedProject } from "../seeds/practice";
import { agrees, linesOf } from "./compare";
import type { Finding } from "./compare";
import { findGaps } from "./gaps";
import { importAll, reconcile } from "./import";
import type { Importing } from "./import";
import { readExport } from "./source";
import type { Source } from "./source";

/* The move as an operator asks for it: look at an export, bring it into the project, compare the
   two. What it prints are counts, former ids and the names of facts, never what a record holds. */

type Tell = (line: string) => void;

/** A step can hold hundreds of records, and nobody waits in front of a screen for it. */
const STEP_DEADLINE_MS = 60_000;
const NOWHERE = "http://127.0.0.1:1/";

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

/** Fills an empty server in this process. Its writes stay held. */
async function rehearseImport(source: Source, now: Date, tell: Tell): Promise<readonly Finding[]> {
  const server = new LocalMedplum();
  await seedProject(async (resource) => {
    const stored = await server.admin.createResource(resource);
    if (!isStored(stored)) throw new Error(`${resource.resourceType} was not stored`);
    return stored;
  }, now);
  const connection = new MedplumConnection({
    baseUrl: NOWHERE,
    accessToken: server.tokenWith(readPolicies().get("importer")),
    send: async (input, init) => server.handle(new Request(input, init)),
  });
  return importAll({ connection, source, totals: memoryTable(), now, tell });
}

async function onExport(
  directory: string,
  tell: Tell,
  checkGaps: boolean,
  run: (source: Source) => Promise<readonly Finding[]>,
): Promise<boolean> {
  const source = readExport(directory);
  tell(`export: ${source.digest}`);
  if (checkGaps && !report(findGaps(source), tell)) return false;
  return report(await run(source), tell);
}

/** Reads an export whole, and tries the import in a Medplum inside this process. */
export const inspectExport = async (directory: string, tell: Tell): Promise<boolean> =>
  onExport(directory, tell, true, async (source) => rehearseImport(source, new Date(), tell));

/** Fills the project, or goes on where an earlier run stopped, and compares the two. */
export const importExport = async (directory: string, tell: Tell): Promise<boolean> =>
  onExport(directory, tell, true, async (source) => importAll(await reach(source, tell)));

/** Only compares the project with the export it was filled from. */
export const reconcileExport = async (directory: string, tell: Tell): Promise<boolean> =>
  onExport(directory, tell, false, async (source) => reconcile(await reach(source, tell)));
