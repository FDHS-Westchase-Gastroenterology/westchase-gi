import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type { AuditAction } from "@/domains/activity/contract/audit-actions";
import { derivePortalReleaseState } from "@/domains/releases/contract";
import type { PortalReleaseState } from "@/domains/releases/contract";
import { answerCommand } from "@/platform/medplum/command";
import { intentOf } from "@/platform/medplum/command-signature";
import { logFailure } from "@/platform/medplum/failure";
import { recordCode, refTo } from "@/platform/medplum/fhir";
import type { Basic, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, RECORD, SYSTEM } from "@/platform/medplum/names";
import { fields, instant, integer, native, orNull, text } from "@/platform/medplum/record-fields";
import { token } from "@/platform/medplum/search";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { readMembers } from "@/platform/session/member";
import { staffReader } from "@/platform/session/reader";

/* Release briefing engagement: one `Basic` per staff member and release, created when opened. */

export type PortalReleaseStep = "acknowledge" | "dismiss" | "guide" | "hide" | "open";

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

export async function getPortalReleaseState(
  actor: Pick<Actor, "id">,
  releaseId: string,
  reader?: FhirReader,
): Promise<PortalReleaseState> {
  try {
    const record = await readEngagement(reader ?? (await staffReader()), actor.id, releaseId);
    return derivePortalReleaseState(record === null ? null : fromEngagement(record));
  } catch (error) {
    logFailure("release briefing", error);
    return { status: "unavailable" };
  }
}

interface Step {
  readonly action: AuditAction;
  readonly next: Engagement;
}

function take(step: PortalReleaseStep, now: Engagement, at: string): Step | null {
  switch (step) {
    case "open":
      return {
        action: AUDIT_ACTIONS.STAFF_RELEASE_VIEW,
        next: { ...now, lastViewedAt: at, viewCount: now.viewCount + 1 },
      };
    case "guide":
      return {
        action: AUDIT_ACTIONS.STAFF_RELEASE_GUIDE_OPEN,
        next: {
          ...now,
          guideOpenedAt: now.guideOpenedAt ?? at,
          lastGuideOpenedAt: at,
          guideOpenCount: now.guideOpenCount + 1,
        },
      };
    case "dismiss":
      return {
        action: AUDIT_ACTIONS.STAFF_RELEASE_DISMISS,
        next: { ...now, lastDismissedAt: at, dismissCount: now.dismissCount + 1 },
      };
    case "acknowledge":
      return now.acknowledgedAt === null
        ? { action: AUDIT_ACTIONS.STAFF_RELEASE_ACKNOWLEDGE, next: { ...now, acknowledgedAt: at } }
        : null;
    case "hide":
      return now.hiddenAt === null
        ? { action: AUDIT_ACTIONS.STAFF_RELEASE_HIDE, next: { ...now, hiddenAt: at } }
        : null;
    default:
      return step satisfies never;
  }
}

const opened = (staffUserId: string, releaseId: string, at: string): Step => ({
  action: AUDIT_ACTIONS.STAFF_RELEASE_OPEN,
  next: {
    releaseId,
    staffUserId,
    firstOpenedAt: at,
    lastViewedAt: at,
    viewCount: 1,
    acknowledgedAt: null,
    hiddenAt: null,
    guideOpenedAt: null,
    lastGuideOpenedAt: null,
    guideOpenCount: 0,
    lastDismissedAt: null,
    dismissCount: 0,
  },
});

/** Records what a staff member did with a release briefing. False when it was not recorded. */
export async function recordPortalRelease(
  actor: Pick<Actor, "id">,
  { step, releaseId }: Readonly<{ step: PortalReleaseStep; releaseId: string }>,
): Promise<boolean> {
  return answerCommand(
    {
      identity: "members",
      family: "release",
      actor: { kind: "staff", id: actor.id },
      key: randomUUID(),
      intent: intentOf({ label: "release-command" }, actor, { step, releaseId }),
      reply: z.boolean(),
      allow: (member) => member !== null && member.onboardedAt !== null,
      refusals: { forbidden: false, conflict: false },
      decide: async ({ reader, tx, now }) => {
        const at = now.toISOString();
        const record = await readEngagement(reader, actor.id, releaseId);
        // Only opening it begins a record; nothing else can come first.
        if (record === null && step !== "open") return { refuse: false };
        const taken =
          record === null
            ? opened(actor.id, releaseId, at)
            : take(step, fromEngagement(record), at);
        if (taken === null) return { refuse: true };
        if (record === null) tx.create({ ...toEngagement(taken.next), id: undefined });
        else tx.update(record, toEngagement(taken.next, record));
        return {
          answer: true,
          audit: {
            action: taken.action,
            effect: record === null ? "C" : "U",
            about: [`Practitioner/${actor.id}`],
            details: { release_id: releaseId },
          },
        };
      },
    },
    { pending: false, unavailable: false },
  );
}
