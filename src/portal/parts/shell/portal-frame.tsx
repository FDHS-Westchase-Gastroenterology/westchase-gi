import Link from "next/link";
import type { ReactNode } from "react";

import { ExternalLink, LogOut, Users } from "@/design/icons";
import { SidebarMenuButton } from "@/design/ui/sidebar";
import { logoutAction } from "@/domains/staff/sign-in-actions";
import type { PortalSessionUser } from "@/platform/session/auth";

import { PortalAccountLinks, PortalNav } from "./navigation/portal-nav";
import { PortalSidebar, SidebarToggle } from "./navigation/portal-sidebar";
import { PortalReleaseUtility } from "./releases/portal-release-briefing";

// The Front Desk Ledger: a persistent desktop index of the four work pages,
// With Settings and Help in its account footer, becomes four thumb-reachable
// Destinations on mobile. The navigation stays put while the
// Appointment-request canvas changes, preserving location and task continuity.
// Below 1366px wide it folds to an icon rail (portal-sidebar.tsx).

/** The rail's avatar: the first letters of the first two names. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function PortalFrame({
  session,
  children,
}: Readonly<{
  session: Pick<PortalSessionUser, "displayName" | "email" | "role">;
  children: ReactNode;
}>) {
  return (
    <div className="portal-workspace min-h-dvh">
      <a href="#portal-main" className="skip-link">
        Skip to staff portal content
      </a>

      <PortalSidebar>
        <Link
          href="/admin"
          className="portal-sidebar-brand"
          aria-label="Westchase Gastroenterology staff portal home"
        >
          <span className="portal-sidebar-mark" aria-hidden="true">
            W
          </span>
          <span className="portal-rail-hidden">
            <strong>Westchase Gastroenterology</strong>
            <small>Staff portal</small>
          </span>
        </Link>

        <PortalNav layout="sidebar" />
        <PortalNav layout="bar" />

        <SidebarToggle />
        <div className="portal-sidebar-account">
          <p className="portal-sidebar-person">
            <span className="portal-sidebar-initials" aria-hidden="true">
              {initialsOf(session.displayName)}
            </span>
            <span data-testid="session-user">{session.displayName}</span>
            <small className="portal-sidebar-person-meta">
              <span className="capitalize">{session.role}</span>
              <span aria-hidden="true">·</span>
              <span data-testid="session-email" title={session.email}>
                {session.email}
              </span>
            </small>
          </p>
          <div className="portal-sidebar-account-actions">
            <PortalAccountLinks />
            <SidebarMenuButton tooltip="View website" render={<Link href="/" prefetch={false} />}>
              <ExternalLink className="h-4 w-4" />
              <span className="portal-rail-label">View website</span>
            </SidebarMenuButton>
            <form action={logoutAction}>
              <SidebarMenuButton tooltip="Sign out" type="submit">
                <LogOut className="h-4 w-4" />
                <span className="portal-rail-label">Sign out</span>
              </SidebarMenuButton>
            </form>
          </div>
        </div>
      </PortalSidebar>

      <div className="portal-stage">
        <header className="portal-mobile-header print-hide">
          <Link href="/admin" className="portal-mobile-brand">
            <span aria-hidden="true">W</span>
            <strong>Staff portal</strong>
          </Link>
          <details className="portal-account-menu">
            <summary role="button" aria-label="Open account menu">
              <Users className="h-5 w-5" />
            </summary>
            <div>
              <p>
                <strong>{session.displayName}</strong>
                <span className="capitalize">{session.role}</span>
              </p>
              <Link href="/admin/audit">Activity log</Link>
              <Link href="/" prefetch={false}>
                View website
              </Link>
              <form action={logoutAction}>
                <button type="submit">Sign out</button>
              </form>
            </div>
          </details>
        </header>

        <PortalReleaseUtility />
        <main id="portal-main" tabIndex={-1}>
          <div className="portal-content">{children}</div>
        </main>
      </div>
    </div>
  );
}
