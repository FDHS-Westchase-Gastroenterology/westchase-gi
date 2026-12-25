"use server";

import { requireRole } from "@/platform/session/auth";

import { PORTAL_RELEASE_BRIEFING } from "./contract/release-briefing-content";
import { parseSupportedPortalReleaseId } from "./contract/release-state";
import { mutatePortalReleaseState } from "./server/release-briefing";
import type { PortalReleaseMutation } from "./server/release-briefing";

export type PortalReleaseActionResult =
  | { ok: true }
  | { ok: false; code: "invalid" | "unavailable" };

async function runPortalReleaseAction(
  mutation: PortalReleaseMutation,
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  const parsedReleaseId = parseSupportedPortalReleaseId(releaseId, PORTAL_RELEASE_BRIEFING.id);
  if (parsedReleaseId === null || parsedReleaseId === "") {
    return { ok: false, code: "invalid" };
  }

  const recorded = await mutatePortalReleaseState(session, {
    mutation,
    releaseId: parsedReleaseId,
  });
  return recorded ? { ok: true } : { ok: false, code: "unavailable" };
}

export async function openPortalReleaseAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("portal_open_staff_release", releaseId);
}

export async function acknowledgePortalReleaseAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("portal_acknowledge_staff_release", releaseId);
}

export async function hidePortalReleaseAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("portal_hide_staff_release", releaseId);
}

export async function recordPortalReleaseGuideOpenAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("portal_record_staff_release_guide_open", releaseId);
}

export async function recordPortalReleaseDismissAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("portal_record_staff_release_dismiss", releaseId);
}
