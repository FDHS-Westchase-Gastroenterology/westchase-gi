import "server-only";

import { z } from "zod";

import {
  derivePortalReleaseState,
  parsePortalReleaseId,
  portalReleaseStateRowSchema,
} from "@/domains/releases/contract/release-state";
import type { PortalReleaseState } from "@/domains/releases/contract/release-state";
import { attempt } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import type { Actor } from "@/platform/session/auth";

export type PortalReleaseMutation =
  | "portal_open_staff_release"
  | "portal_acknowledge_staff_release"
  | "portal_hide_staff_release"
  | "portal_record_staff_release_guide_open"
  | "portal_record_staff_release_dismiss";

export async function getPortalReleaseState(
  actor: Actor,
  releaseId: string,
  now: Date = new Date(),
  db?: ServiceClient,
): Promise<PortalReleaseState> {
  const parsedReleaseId = parsePortalReleaseId(releaseId);
  if (parsedReleaseId === null) return { status: "unavailable" };

  try {
    const result = await (db ?? serviceClient())
      .from("portal_release_states")
      .select("first_opened_at, acknowledged_at, hidden_at")
      .eq("staff_user_id", actor.id)
      .eq("release_id", parsedReleaseId)
      .maybeSingle();

    if (result.error !== null) return { status: "unavailable" };
    if (result.data === null) return derivePortalReleaseState(null, now);
    const parsed = portalReleaseStateRowSchema.safeParse(result.data);
    if (!parsed.success) return { status: "unavailable" };
    return derivePortalReleaseState(parsed.data, now);
  } catch {
    return { status: "unavailable" };
  }
}

/** Records what a staff member did with a release briefing. False when it was not recorded. */
export async function mutatePortalReleaseState(
  actor: Actor,
  { mutation, releaseId }: Readonly<{ mutation: PortalReleaseMutation; releaseId: string }>,
  db?: CallConnection,
): Promise<boolean> {
  const recorded = await attempt(
    mutation,
    { p_user_id: actor.id, p_release_id: releaseId },
    z.boolean(),
    db,
  );
  return recorded.ok;
}
