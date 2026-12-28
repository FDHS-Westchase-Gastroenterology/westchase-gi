import "server-only";

import { z } from "zod";

import {
  codeOf,
  extCode,
  extensionsOf,
  extGroup,
  extInstant,
  instantIn,
  otherExtensions,
  recordCode,
  refTo,
} from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";

import { STAFF_TOUR_STATUSES, STAFF_TOURS } from "./tours";
import type { StaffTour, StaffTourStatus } from "./tours";

/* What the portal remembers about one staff member that is not about their access: when they last
   signed in, and the tours they have taken. It is one `Basic` for each person, made when there is
   first something to keep. */

export interface StaffTourRecord {
  readonly tour: StaffTour;
  readonly status: StaffTourStatus;
  readonly recordedAt: string;
}

const tourSchema = z.object({
  tour: z.enum(STAFF_TOURS),
  status: z.enum(STAFF_TOUR_STATUSES),
  recordedAt: z.string(),
});

export const readMemberState = async (
  reader: FhirReader,
  memberId: string,
): Promise<Stored<Basic> | null> =>
  reader.only("Basic", { identifier: token(IDENTIFIER.member, memberId) });

export const toursIn = (state: Basic | null): readonly StaffTourRecord[] =>
  extensionsOf(state ?? undefined, "tour").flatMap((group) => {
    const tour = tourSchema.safeParse({
      tour: codeOf(group, "name"),
      status: codeOf(group, "status"),
      recordedAt: instantIn(group, "at"),
    });
    return tour.success ? [tour.data] : [];
  });

export const lastSignInIn = (state: Basic | null): string | null =>
  instantIn(state ?? undefined, "last-sign-in");

export const toMemberState = (
  memberId: string,
  {
    tours,
    lastSignInAt,
  }: { readonly tours: readonly StaffTourRecord[]; readonly lastSignInAt: string | null },
  current?: Basic,
): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.member),
  subject: refTo("Practitioner", memberId),
  identifier: [{ system: IDENTIFIER.member, value: memberId }],
  extension: [
    ...otherExtensions(current, ["last-sign-in", "tour"]),
    ...extInstant("last-sign-in", lastSignInAt),
    ...tours.map(({ tour, status, recordedAt }) =>
      extGroup("tour", [
        ...extCode("name", tour),
        ...extCode("status", status),
        ...extInstant("at", recordedAt),
      ]),
    ),
  ],
});
