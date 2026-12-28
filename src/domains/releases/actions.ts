"use server";

import { requireRole } from "@/platform/session/auth";

import { PORTAL_RELEASE_BRIEFING } from "./contract";
import { recordPortalRelease } from "./server/release-briefing";
import type { PortalReleaseStep } from "./server/release-briefing";

export type PortalReleaseActionResult =
  | { ok: true }
  | { ok: false; code: "invalid" | "unavailable" };

async function runPortalReleaseAction(
  step: PortalReleaseStep,
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  // The browser names the release, so only the current one is recorded.
  if (releaseId !== PORTAL_RELEASE_BRIEFING.id) return { ok: false, code: "invalid" };

  const recorded = await recordPortalRelease(session, { step, releaseId });
  return recorded ? { ok: true } : { ok: false, code: "unavailable" };
}

export async function openPortalReleaseAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("open", releaseId);
}

export async function acknowledgePortalReleaseAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("acknowledge", releaseId);
}

export async function hidePortalReleaseAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("hide", releaseId);
}

export async function recordPortalReleaseGuideOpenAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("guide", releaseId);
}

export async function recordPortalReleaseDismissAction(
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  return runPortalReleaseAction("dismiss", releaseId);
}
