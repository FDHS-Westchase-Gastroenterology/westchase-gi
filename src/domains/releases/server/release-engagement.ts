import "server-only";

import { z } from "zod";

import { logFailure } from "@/platform/medplum/failure";
import { recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { fields, instant, integer, native, orNull, text } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import { readMembers } from "@/platform/session/member";
import { staffReader } from "@/platform/session/reader";

/* What each staff member did with a release briefing, one `Basic` for each person and release,
   made when they first open it. */

const count = (name: string) => integer(name, z.int().min(0));
const time = (name: string) => orNull(instant(name));

const engagementFields = fields({
  staffUserId: native(z.string().min(1)),
  releaseId: text("release", z.string().min(1)),
  firstOpenedAt: instant("first-opened-at"),
  lastViewedAt: instant("last-viewed-at"),
  viewCount: integer("view-count", z.int().min(1)),
  acknowledgedAt: time("acknowledged-at"),
  hiddenAt: time("hidden-at"),
  guideOpenedAt: time("guide-opened-at"),
  lastGuideOpenedAt: time("last-guide-opened-at"),
  guideOpenCount: count("guide-open-count"),
  lastDismissedAt: time("last-dismissed-at"),
  dismissCount: count("dismiss-count"),
});

/** Something that is counted has a first and a last time exactly when it has happened. */
const isConsistentPair = (times: number, first: string | null, last: string | null) =>
  times === 0
    ? first === null && last === null
    : first !== null && last !== null && Date.parse(last) >= Date.parse(first);

const engagementSchema = engagementFields.schema
  .refine((e) => Date.parse(e.lastViewedAt) >= Date.parse(e.firstOpenedAt))
  .refine((e) => isConsistentPair(e.guideOpenCount, e.guideOpenedAt, e.lastGuideOpenedAt))
  .refine((e) => (e.dismissCount === 0) === (e.lastDismissedAt === null));
export type Engagement = Readonly<z.output<typeof engagementSchema>>;

export type PortalReleaseEngagementRow = Engagement & {
  readonly displayName: string;
  readonly email: string;
  readonly active: boolean;
};

export type PortalReleaseEngagementResult =
  | { status: "available"; rows: readonly PortalReleaseEngagementRow[] }
  | { status: "unavailable" };

/** What the record says, or an error when it says something that cannot have happened. */
export const fromEngagement = (record: Basic): Engagement =>
  engagementSchema.parse({
    ...engagementFields.read(record),
    staffUserId: record.subject?.reference?.split("/").at(1),
  });

const nameOf = (staffId: string, releaseId: string) => `${staffId}/${releaseId}`;

export const toEngagement = (engagement: Engagement, current?: Stored<Basic>): Basic => ({
  ...current,
  resourceType: "Basic",
  code: recordCode(RECORD.release),
  subject: refTo("Practitioner", engagement.staffUserId),
  identifier: [
    { system: IDENTIFIER.release, value: nameOf(engagement.staffUserId, engagement.releaseId) },
  ],
  extension: engagementFields.write(engagement, current),
});

export const readEngagement = async (
  reader: FhirReader,
  staffId: string,
  releaseId: string,
): Promise<Stored<Basic> | null> =>
  reader.only("Basic", { identifier: token(IDENTIFIER.release, nameOf(staffId, releaseId)) });

/** Everyone who opened a release's briefing, newest first; all of them, or `unavailable`. */
export async function getPortalReleaseEngagement(
  releaseId: string,
  reader?: FhirReader,
): Promise<PortalReleaseEngagementResult> {
  try {
    const fhir = reader ?? (await staffReader());
    const [{ matches }, members] = await Promise.all([
      fhir.all("Basic", { code: token(SYSTEM.record, RECORD.release) }),
      readMembers(fhir),
    ]);
    const people = new Map(members.map((member) => [member.id, member]));
    const rows = matches
      .map((record) => fromEngagement(record))
      .filter((engagement) => engagement.releaseId === releaseId)
      .map((engagement) => {
        const { displayName, email, active } = z
          .object({ displayName: z.string().min(1), email: z.string().min(1), active: z.boolean() })
          .parse(people.get(engagement.staffUserId));
        return { ...engagement, displayName, email, active };
      })
      .toSorted(
        (a, b) =>
          Date.parse(b.firstOpenedAt) - Date.parse(a.firstOpenedAt) ||
          a.staffUserId.localeCompare(b.staffUserId),
      );
    return { status: "available", rows };
  } catch (error) {
    logFailure("release engagement", error);
    return { status: "unavailable" };
  }
}
