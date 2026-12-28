import type { MedplumConnection } from "@/platform/medplum/connection";
import { MedplumFailure } from "@/platform/medplum/failure";
import { stringIn } from "@/platform/medplum/fhir";
import { FhirReader } from "@/platform/medplum/search";
import type { ItemTable } from "@/platform/store/table";

import { compareEvidence } from "./checks/evidence";
import { comparePatientRecords } from "./checks/patients";
import { comparePeople } from "./checks/people";
import { comparePractice } from "./checks/practice";
import { compareDeliveries, compareRequests } from "./checks/requests";
import { agrees, none } from "./compare";
import type { Finding } from "./compare";
import { Crosswalk } from "./crosswalk";
import { carryOutUnits, ImportRefused, markCompared, openRevision } from "./engine";
import type { Move } from "./engine";
import { UNITS } from "./order";
import { People } from "./people";
import type { Source } from "./source";
import { moveTotals } from "./totals";

/* The whole move: from nothing to a project that was compared with its export. */

/** What an import fills. None of it may be there before the first step. */
const FILLED = [
  "Appointment",
  "HealthcareService",
  "Location",
  "Patient",
  "Person",
  "Practitioner",
  "Task",
] as const;

async function assertEmpty(reader: FhirReader): Promise<void> {
  const found = await Promise.all(
    FILLED.map(async (type) => ((await reader.first(type, {}, 1)).length === 0 ? [] : [type])),
  );
  const filled = found.flat();
  if (filled.length > 0) {
    throw new ImportRefused(
      `An import fills an empty project, and this one has ${filled.join(", ")}`,
    );
  }
}

async function begin(
  connection: MedplumConnection,
  source: Source,
  now: Date,
): Promise<{ readonly move: Move; readonly isBegun: boolean }> {
  const reader = new FhirReader(connection);
  const revision = await openRevision(reader, source);
  const ids = new Crosswalk();
  await ids.load(reader);
  return {
    move: { source, reader, ids, people: new People(source, ids), now },
    isBegun: stringIn(revision, "import-source") !== null,
  };
}

/** One part of the comparison. The portal reads no record that contradicts itself, so a part that
 * holds one ends there and disagrees. */
const compared = async (
  part: string,
  findings: Promise<readonly Finding[]>,
): Promise<readonly Finding[]> => {
  try {
    return await findings;
  } catch (error) {
    if (!(error instanceof MedplumFailure) || error.kind !== "integrity") throw error;
    return [none(`${part} that can be read`, ["at least one record contradicts itself"])];
  }
};

/** Compares everything the project holds with the export it was filled from. */
const compareAll = async (move: Move): Promise<readonly Finding[]> => [
  ...(await compared("staff records", comparePeople(move))),
  ...(await compared("settings", comparePractice(move))),
  ...(await compared("requests", compareRequests(move))),
  ...(await compared("patients' records", comparePatientRecords(move))),
  ...(await compared("emails", compareDeliveries(move))),
  ...(await compared("events and receipts", compareEvidence(move))),
];

export interface Importing {
  readonly connection: MedplumConnection;
  readonly source: Source;
  readonly totals: ItemTable;
  readonly now: Date;
  readonly tell: (line: string) => void;
}

/** Compares an import with its export, and says on the revision when they agree. */
export async function reconcile({
  connection,
  source,
  totals,
  now,
}: Omit<Importing, "tell">): Promise<readonly Finding[]> {
  const { move, isBegun } = await begin(connection, source, now);
  if (!isBegun) {
    throw new ImportRefused(
      "There is nothing to compare: no import was begun since writes are held",
    );
  }
  const findings = [...(await compareAll(move)), await moveTotals(source, totals)];
  await markCompared(
    connection,
    move,
    findings.every((finding) => agrees(finding)),
  );
  return findings;
}

/** Moves an export into the project, or goes on with it, and compares the two afterwards. */
export async function importAll(importing: Importing): Promise<readonly Finding[]> {
  const { connection, source, now, tell } = importing;
  const { move, isBegun } = await begin(connection, source, now);
  if (!isBegun) await assertEmpty(move.reader);
  await carryOutUnits(connection, move, UNITS, tell);
  return reconcile(importing);
}
