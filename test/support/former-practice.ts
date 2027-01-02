import { mock } from "node:test";
import { fileURLToPath } from "node:url";

import { connectAs } from "@/platform/medplum/clients";
import { otherExtensions } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE } from "@/platform/medplum/names";
import { FhirReader } from "@/platform/medplum/search";
import { accessStateOf, toStaffAccess } from "@/platform/session/member";
import { table } from "@/platform/store/stores";

import type { Finding } from "../../medplum/importer/compare";
import { Crosswalk } from "../../medplum/importer/crosswalk";
import { importAll, reconcile } from "../../medplum/importer/import";
import { TABLE_NAMES } from "../../medplum/importer/schema";
import { readExport, readInventory, sourceFrom } from "../../medplum/importer/source";
import type { Source } from "../../medplum/importer/source";
import { seedProject } from "../../medplum/seeds/practice";
import { startMedplum } from "./medplum";
import type { TestMedplum, TestStaff } from "./medplum";
import { memberWith } from "./staff";

/* The former portal's export that the importer is tried on, and a project to move it into. The
   folder beside this file was made by medplum/importer/legacy/former-portal.ts: a fictional
   practice that worked in the former portal's own database. Everybody in it is invented. */

export const EXPORT_FOLDER = fileURLToPath(new URL("former-portal/", import.meta.url));
export const FORMER = readExport(EXPORT_FOLDER);

type Rows = Readonly<Record<string, unknown>>;

/** The same export with some of its tables changed. */
export const exportWith = (
  changes: Readonly<Record<string, (rows: readonly Rows[]) => readonly Rows[]>>,
): Source => {
  const changed = new Map(Object.entries(changes));
  return sourceFrom(
    Object.fromEntries(
      TABLE_NAMES.map((name) => {
        const rows: readonly Rows[] = FORMER.rows(name);
        return [name, changed.get(name)?.(rows) ?? rows];
      }),
    ),
  );
};

/** The row of a request or a patient, by the fictional name on it. */
export function formerly<Name extends "patients" | "requests">(kind: Name, name: string) {
  const row = FORMER.rows(kind).find((one) => one.name === name);
  if (row === undefined) throw new Error(`Nobody in the ${kind} of the export is called ${name}`);
  return row;
}

export interface Cutover {
  readonly medplum: TestMedplum;
  readonly move: (source?: Source) => Promise<readonly Finding[]>;
  readonly compare: () => Promise<readonly Finding[]>;
  /** The id a record has now, by the one it had. */
  readonly idOf: (type: Parameters<Crosswalk["get"]>[0], former: string) => Promise<string>;
  /** The record every write goes past. */
  readonly revision: () => Promise<Stored<Basic>>;
  /** Opens writes, as the operator's tool does once everything was found to agree. */
  readonly open: () => Promise<void>;
  /** Somebody who has set up their new sign-in. Until then the portal knows them and lets them do
   * nothing. */
  readonly backAtWork: (email: string) => Promise<TestStaff>;
}

/** A project as a deployment leaves it: empty, and with writes held. It is two minutes after the
 * former portal was closed. */
export async function startCutover(): Promise<Cutover> {
  mock.timers.reset();
  const now = Date.parse(readInventory(EXPORT_FOLDER).takenAt) + 2 * 60_000;
  const medplum = await startMedplum(async (create) => seedProject(create, new Date(now)));
  mock.timers.enable({ apis: ["Date"], now });
  const importing = async (source: Source) => ({
    connection: await connectAs("importer"),
    source,
    totals: table("telemetry"),
    now: new Date(),
    tell: () => undefined,
  });
  const revision = async () => {
    const identifier = `${IDENTIFIER.practice}|${PRACTICE}`;
    const [found] = await medplum.records.all("Basic", { identifier });
    return found;
  };
  return {
    medplum,
    revision,
    move: async (source = FORMER) => importAll(await importing(source)),
    compare: async () => reconcile(await importing(FORMER)),
    async idOf(type, former) {
      const ids = new Crosswalk();
      await ids.load(new FhirReader(await connectAs("importer")));
      return ids.get(type, former);
    },
    async open() {
      const held = await revision();
      const kept = otherExtensions(held, ["writes-held-at", "import-source", "import-verified-at"]);
      await medplum.records.update({ ...held, extension: [...kept] });
    },
    async backAtWork(email) {
      const member = await memberWith(email);
      if (member?.onboardedAt !== null || member.change?.kind !== "invite") {
        throw new Error(`${email} was not left to be invited`);
      }
      const state = {
        ...accessStateOf(member),
        change: null,
        onboardedAt: new Date().toISOString(),
      };
      const { id, meta } = member.access;
      await medplum.records.update({ ...toStaffAccess(member.id, state, member.access), id, meta });
      return { id: member.id, email, role: member.role };
    },
  };
}
