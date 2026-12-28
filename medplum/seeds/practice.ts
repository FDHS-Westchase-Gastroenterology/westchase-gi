import type { OfficeDay } from "@/domains/scheduling/server/model";
import { toConfiguration } from "@/domains/scheduling/server/records/configuration-record";
import type { OfficeRecord } from "@/domains/scheduling/server/records/office-record";
import { toLocation, toOfficeSchedule } from "@/domains/scheduling/server/records/office-record";
import type { Resource, Stored } from "@/platform/medplum/fhir";
import { extInstant, recordCode } from "@/platform/medplum/fhir";
import { IDENTIFIER, PRACTICE, RECORD } from "@/platform/medplum/names";

import { deployedWith, readManifest } from "../operator/definitions";

/* What a new project needs before the portal can do anything: the practice itself, its revision,
   its booking settings, and its two offices. Everything else is added through the portal's own
   commands. The addresses and hours here are fictional. */

export type Create = <T extends Resource>(resource: T) => Promise<Stored<T>>;

const identifier = [{ system: IDENTIFIER.practice, value: PRACTICE }];

/** With a time to hold writes since, nobody but the importer can change anything until an
 * operator opens them, as after a deployment. */
export async function seedProject(create: Create, heldSince: Date | null = null): Promise<void> {
  await create({
    resourceType: "Basic",
    code: recordCode(RECORD.revision),
    identifier,
    extension: [
      ...deployedWith(readManifest(), new Date()),
      ...extInstant("writes-held-at", heldSince?.toISOString() ?? null),
    ],
  });
  await create({
    resourceType: "Organization",
    name: "Fictional GI Practice",
    active: true,
    identifier,
  });
}

/** Weekdays from Monday to Friday with the same times. */
export const workweek = (openMinute: number, closeMinute: number): readonly OfficeDay[] =>
  [1, 2, 3, 4, 5].map((weekday) => ({ weekday, openMinute, closeMinute }));

const office = (name: string, requestLocation: "lutz" | "tampa"): OfficeRecord => ({
  name,
  requestLocation,
  active: true,
  street: requestLocation === "tampa" ? "100 Example Avenue" : "200 Sample Road",
  city: name,
  region: "FL",
  postal: "00000",
  mapsQuery: `Fictional office, ${name}`,
  version: 1,
  detailsVersion: 1,
  hours: workweek(480, 1020),
});

export interface SeededPractice {
  readonly configurationId: string;
  readonly tampaId: string;
  readonly lutzId: string;
}

/** The booking settings and both offices, open Monday to Friday from 8 to 5. */
export async function seedScheduling(create: Create): Promise<SeededPractice> {
  const configuration = await create(
    toConfiguration({ bookingInterval: 60, version: 1, types: [] }),
  );
  const [tampa, lutz] = await Promise.all(
    [office("Tampa", "tampa"), office("Lutz", "lutz")].map(async (record) => {
      const location = await create(toLocation(record));
      await create(toOfficeSchedule(location.id, []));
      return location;
    }),
  );
  return { configurationId: configuration.id, tampaId: tampa.id, lutzId: lutz.id };
}
