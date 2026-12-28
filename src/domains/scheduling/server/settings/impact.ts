import "server-only";

import type { SettingsConflict } from "@/domains/scheduling/contract/settings-contracts";
import { heldBy } from "@/domains/scheduling/server/discovery";
import { allows } from "@/domains/scheduling/server/hours-rules";
import type { Hours, VisitStatus } from "@/domains/scheduling/server/model";
import { listNameOf, readPatientNames } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import { practiceDate } from "@/platform/time/week-calendar";

/* What a change of hours, time off or closed days means for visits already booked. The same rules
   answer a preview, a refusal, Undo and the list of visits that need a new time. */

const EXPECTED = ["scheduled", "checked_in"] as const satisfies readonly VisitStatus[];
const KEPT = [...EXPECTED, "completed"] as const satisfies readonly VisitStatus[];

/** Whether a visit is still to come or under way. */
export const isExpected = ({ status }: Pick<Visit, "status">) =>
  EXPECTED.some((expected) => expected === status);

/** Whether a visit takes its provider's time that day: anything but a no-show or a cancellation. */
export const isKept = ({ status }: Pick<Visit, "status">) => KEPT.some((kept) => kept === status);

/** The visits a provider's old hours held and their new ones would not, from an instant on. */
export const strandedBy = (
  visits: readonly Visit[],
  { before, after, from }: { readonly before: Hours; readonly after: Hours; readonly from: number },
): readonly Visit[] =>
  visits.filter(
    (visit) =>
      isKept(visit) &&
      Date.parse(visit.startsAt) >= from &&
      allows(before, visit.officeId, heldBy(visit)) &&
      !allows(after, visit.officeId, heldBy(visit)),
  );

const named = <T extends { readonly id: string }>(items: readonly T[], id: string): T => {
  const found = items.find((item) => item.id === id);
  if (found === undefined) throw new MedplumFailure("integrity");
  return found;
};

/** Visits as staff read them in a list, soonest first. */
export async function describe(
  reader: FhirReader,
  { offices, providers, types }: Practice,
  visits: readonly Visit[],
): Promise<readonly (Required<SettingsConflict> & { readonly visit: Visit })[]> {
  if (visits.length === 0) return [];
  const names = await readPatientNames(reader, visits);
  return visits
    .toSorted((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id))
    .map((visit) => {
      const patientName = names.get(visit.patientId);
      if (patientName === undefined) throw new MedplumFailure("integrity");
      const type = named(types, visit.typeId);
      return {
        id: visit.id,
        version: String(visit.version),
        startsAt: visit.startsAt,
        endsAt: visit.endsAt,
        date: practiceDate(new Date(visit.startsAt)),
        appointmentType: type.name,
        appointmentTypeIcon: type.icon,
        locationName: named(offices, visit.officeId).name,
        providerName: named(providers, visit.providerId).name,
        patientName,
        patientListName: listNameOf(patientName),
        visit,
      };
    });
}

/** The same, as an answer carries them. */
export const conflictsFrom = async (
  reader: FhirReader,
  practice: Practice,
  visits: readonly Visit[],
): Promise<readonly SettingsConflict[]> =>
  (await describe(reader, practice, visits)).map(({ visit: _visit, ...conflict }) => conflict);
