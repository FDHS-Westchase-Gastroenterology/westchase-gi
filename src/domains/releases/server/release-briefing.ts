import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import type { AuditAction } from "@/domains/activity/contract/audit-actions";
import { derivePortalReleaseState } from "@/domains/releases/contract";
import type { PortalReleaseState } from "@/domains/releases/contract";
import { answerCommand } from "@/platform/medplum/command";
import { logFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { staffReader } from "@/platform/session/reader";

import { fromEngagement, readEngagement, toEngagement } from "./release-engagement";
import type { Engagement } from "./release-engagement";

export type PortalReleaseStep = "acknowledge" | "dismiss" | "guide" | "hide" | "open";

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

/** What a step leaves behind; null when it was taken before and is not counted again. */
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
      intent: {
        signing: { label: "release-command" },
        fields: () => ({ actorId: actor.id, command: { step, releaseId } }),
      },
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
