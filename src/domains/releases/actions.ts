"use server";

import { requireRole } from "@/platform/session/auth";

import { PORTAL_RELEASE_BRIEFING } from "./contract";
import { recordPortalRelease } from "./server/release-briefing";
import type { PortalReleaseStep } from "./server/release-briefing";

export type PortalReleaseActionResult =
  | { ok: true }
  | { ok: false; code: "invalid" | "unavailable" };

export async function recordPortalReleaseAction(
  step: PortalReleaseStep,
  releaseId: string,
): Promise<PortalReleaseActionResult> {
  const session = await requireRole("staff", { unauthenticated: "throw" });
  // The browser names the release, so only the current one is recorded.
  if (releaseId !== PORTAL_RELEASE_BRIEFING.id) return { ok: false, code: "invalid" };

  const recorded = await recordPortalRelease(session, { step, releaseId });
  return recorded ? { ok: true } : { ok: false, code: "unavailable" };
}
