"use server";

import { mutatePortalReleaseState } from "@/lib/portal/releases/release-briefing";
import type { PortalReleaseMutation } from "@/lib/portal/releases/release-briefing";
import { PORTAL_RELEASE_BRIEFING } from "@/lib/portal/releases/release-briefing-content";
import { parseSupportedPortalReleaseId } from "@/lib/portal/releases/release-state";
import { requireRole } from "@/platform/session/auth";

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

  try {
    await mutatePortalReleaseState(session, mutation, parsedReleaseId);
    return { ok: true };
  } catch {
    return { ok: false, code: "unavailable" };
  }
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
