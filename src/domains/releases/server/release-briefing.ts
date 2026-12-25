import "server-only";

import { z } from "zod";

import {
  derivePortalReleaseState,
  portalReleaseStateRowSchema,
} from "@/domains/releases/contract/release-state";
import type { PortalReleaseState } from "@/domains/releases/contract/release-state";
import { attempt } from "@/platform/database/call";
import type { CallConnection } from "@/platform/database/call";
import { serviceClient } from "@/platform/database/service-client";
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
): Promise<PortalReleaseState> {
  try {
    const result = await serviceClient()
      .from("portal_release_states")
      .select("first_opened_at, acknowledged_at, hidden_at")
      .eq("staff_user_id", actor.id)
      .eq("release_id", releaseId)
      .maybeSingle();

    if (result.error !== null) return { status: "unavailable" };
    const row = portalReleaseStateRowSchema.nullable().safeParse(result.data);
    return row.success ? derivePortalReleaseState(row.data) : { status: "unavailable" };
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
