export const PORTAL_RELEASE_BRIEFING = {
  id: "2026-08-06-appointment-workflow",
  publishedAt: "2026-08-06T05:00:00-04:00",
  guideHref: "/admin/help#appointment-workflow-guide",
} as const;

const PORTAL_RELEASE_WINDOW_MS = 48 * 60 * 60 * 1000;

export function isPortalReleaseEligible(onboardedAt: string): boolean {
  const onboarded = Date.parse(onboardedAt);
  const published = Date.parse(PORTAL_RELEASE_BRIEFING.publishedAt);
  return Number.isFinite(onboarded) && onboarded < published;
}

export type PortalReleaseState =
  | { status: "unseen" }
  | {
      status: "available";
      firstOpenedAt: string;
      acknowledgedAt: string | null;
    }
  | { status: "hidden" }
  | { status: "expired" }
  | { status: "unavailable" };

/** Where a staff member is with a briefing, given what they did with it so far. */
export function derivePortalReleaseState(
  engagement: Readonly<{
    firstOpenedAt: string;
    acknowledgedAt: string | null;
    hiddenAt: string | null;
  }> | null,
): PortalReleaseState {
  if (engagement === null) return { status: "unseen" };
  const { firstOpenedAt, acknowledgedAt, hiddenAt } = engagement;
  if (hiddenAt !== null) return { status: "hidden" };
  if (Date.parse(firstOpenedAt) + PORTAL_RELEASE_WINDOW_MS <= Date.now()) {
    return { status: "expired" };
  }
  return { status: "available", firstOpenedAt, acknowledgedAt };
}
