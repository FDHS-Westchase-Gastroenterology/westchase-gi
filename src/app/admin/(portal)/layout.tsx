import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";

import { PortalOverlays } from "@/design/ui/toaster";
import { isPortalReleaseEligible, PORTAL_RELEASE_BRIEFING } from "@/domains/releases/contract";
import { getPortalReleaseState } from "@/domains/releases/server/release-briefing";
import { getSessionUser } from "@/platform/session/auth";
import { idleLimitMs } from "@/platform/session/sessions";
import { PortalCommands } from "@/portal/parts/shell/commands/portal-commands";
import { IdleSignOut } from "@/portal/parts/shell/idle-sign-out";
import { TourProvider } from "@/portal/parts/shell/onboarding/tour-runner";
import { PortalQuestions } from "@/portal/parts/shell/portal-dialog";
import { PortalFrame } from "@/portal/parts/shell/portal-frame";
import { PortalReleaseProvider } from "@/portal/parts/shell/releases/portal-release-briefing";

import "@/portal/parts/shell/portal-shell.css";
import "@/portal/parts/shell/interaction-states.css";
import "@/portal/parts/shell/screen-chrome.css";
import "@/portal/parts/shell/wgi-paints.css";

export default async function PortalLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSessionUser();
  if (!session) redirect("/admin/login");

  // The release briefing waits until no tour is running, so the two never stack.
  const releaseEligible =
    session.pendingTour === null && isPortalReleaseEligible(session.onboardedAt);
  const releaseState = releaseEligible
    ? await getPortalReleaseState(session, PORTAL_RELEASE_BRIEFING.id)
    : ({ status: "hidden" } as const);
  // A tour Help started carries its start time, so the runner begins it at the first step.
  const tourStartedAt =
    session.tours.find((record) => record.tour === session.pendingTour)?.recordedAt ?? null;

  return (
    <PortalReleaseProvider eligible={releaseEligible} initialState={releaseState}>
      {/* The first-sign-in tour (tour-runner.tsx) wraps the workspace, so
          the screens it walks through can read which step is showing. */}
      <TourProvider tour={session.pendingTour} startedAt={tourStartedAt}>
        {/* Find patient and Add request belong to every page. The key is per
            render, and a request that lands reads the page again, so a double
            submit adds one request. */}
        <PortalCommands addRequestKey={randomUUID()}>
          <PortalFrame session={session}>{children}</PortalFrame>
        </PortalCommands>
      </TourProvider>
      {/* Save feedback lives with the shell, so a toast outlives the surface
          that earned it (the home record card closes on a confirmed save). */}
      <PortalOverlays />
      <PortalQuestions />
      <IdleSignOut limitMs={idleLimitMs()} />
    </PortalReleaseProvider>
  );
}
