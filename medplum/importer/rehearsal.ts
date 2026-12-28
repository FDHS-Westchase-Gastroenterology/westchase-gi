import { MedplumConnection } from "@/platform/medplum/connection";
import { isStored } from "@/platform/medplum/fhir";
import { memoryTable } from "@/platform/store/memory-table";

import { LocalMedplum } from "../local/server";
import { readPolicies } from "../operator/definitions";
import { seedProject } from "../seeds/practice";
import type { Finding } from "./compare";
import { importAll } from "./import";
import type { Importing } from "./import";
import type { Source } from "./source";

/* Moves an export into a Medplum that exists only in this process, with the same rules, profiles
   and access policy as the real one, so that whatever would stop the import is known before the
   practice waits for it. Nothing leaves the machine. */

const NOWHERE = "http://127.0.0.1:1/";

/** Fills an empty server in this process. Its writes stay held. */
export async function importLocally(
  server: LocalMedplum,
  importing: Omit<Importing, "connection">,
): Promise<readonly Finding[]> {
  await seedProject(async (resource) => {
    const stored = await server.admin.createResource(resource);
    if (!isStored(stored)) throw new Error(`${resource.resourceType} was not stored`);
    return stored;
  }, importing.now);
  const connection = new MedplumConnection({
    baseUrl: NOWHERE,
    accessToken: server.tokenWith(readPolicies().get("importer")),
    send: async (input, init) => server.handle(new Request(input, init)),
  });
  return importAll({ ...importing, connection });
}

export const rehearseImport = async (
  source: Source,
  now: Date,
  tell: (line: string) => void,
): Promise<readonly Finding[]> =>
  importLocally(new LocalMedplum(), { source, now, tell, totals: memoryTable() });
