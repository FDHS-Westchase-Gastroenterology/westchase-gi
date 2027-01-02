import "server-only";

import { z } from "zod";

import { extensionsOf, instantIn, recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD } from "@/platform/medplum/names";
import { code, fields, groups, instant, orNull } from "@/platform/medplum/record-fields";
import type { RecordOf } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

import { STAFF_TOUR_STATUSES, STAFF_TOURS } from "./tours";

/* What the portal remembers about one staff member that is not about their access: when they last
   signed in, and the tours they have taken. It is one `Basic` for each person, made when there is
   first something to keep. */

const tour = fields({
  tour: code("name", z.enum(STAFF_TOURS)),
  status: code("status", z.enum(STAFF_TOUR_STATUSES)),
  recordedAt: instant("at"),
});
export type StaffTourRecord = RecordOf<typeof tour>;

const stateFields = fields({
  lastSignInAt: orNull(instant("last-sign-in")),
  tours: groups("tour", tour),
});

export const readMemberState = async (
  reader: FhirReader,
  memberId: string,
): Promise<Stored<Basic> | null> =>
  reader.only("Basic", { identifier: token(IDENTIFIER.member, memberId) });

export const toursIn = (state: Basic | null): readonly StaffTourRecord[] =>
  extensionsOf(state ?? undefined, "tour").flatMap((group) => {
    const taken = tour.schema.safeParse(tour.read(group));
    return taken.success ? [taken.data] : [];
  });

export const lastSignInIn = (state: Basic | null): string | null =>
  instantIn(state ?? undefined, "last-sign-in");

export const toMemberState = (
  memberId: string,
  state: RecordOf<typeof stateFields>,
  current?: Basic,
): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.member),
  subject: refTo("Practitioner", memberId),
  identifier: [{ system: IDENTIFIER.member, value: memberId }],
  extension: stateFields.write(state, current),
});
