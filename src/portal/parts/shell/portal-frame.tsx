import Link from "next/link";
import type { ReactNode } from "react";

import { PlainButton } from "@/design/ui/button";
import { logoutAction } from "@/domains/staff/sign-in-actions";
import type { PortalSessionUser } from "@/platform/session/auth";

import { FinderButton, FinderField } from "./commands/finder-trigger";
import { AccountMenu } from "./navigation/account-menu";
import { MORE_ITEMS } from "./navigation/destinations";
import { PortalNav, PortalSidebar, SidebarToggle } from "./navigation/portal-nav";
import { PortalReleaseUtility } from "./releases/portal-release-briefing";

/* The portal's frame: the navy index beside an inset canvas. The index
   holds Find patient, the four work pages, Settings and Help, and who is
   signed in. Below 1366px it folds to a rail of icons; on a phone it is a
   bar of Home, Schedule, Activity and More, and More holds everything the
   bar has no place for. The index stays put while the canvas changes. */

type Session = Pick<PortalSessionUser, "displayName" | "email" | "role">;

/* What a menu shows before the script runs: the same ways out, as links and
   a form the server answers. */
function Fallback({ session, more }: Readonly<{ session: Session; more: boolean }>) {
  return (
    <div className="portal-more-panel">
      <p>
        <strong>{session.displayName}</strong>
        <span>{session.email}</span>
      </p>
      {more
        ? MORE_ITEMS.map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))
        : null}
      <Link href="/" prefetch={false}>
        View website
      </Link>
      <form action={logoutAction}>
        <PlainButton type="submit">Sign out</PlainButton>
      </form>
    </div>
  );
}

export function PortalFrame({
  session,
  children,
}: Readonly<{
  session: Session;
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
            <strong>Westchase GI</strong>
            <small>Staff portal</small>
          </span>
        </Link>

        <FinderField />
        <PortalNav layout="primary" />
        <PortalNav layout="bar">
          <AccountMenu session={session} variant="more">
            <Fallback session={session} more />
          </AccountMenu>
        </PortalNav>

        <div className="portal-sidebar-foot">
          <PortalNav layout="utility" />
          <SidebarToggle />
          <AccountMenu session={session} variant="account">
            <Fallback session={session} more={false} />
          </AccountMenu>
        </div>
      </PortalSidebar>

      <div className="portal-stage">
        <header className="portal-mobile-header print-hide">
          <Link href="/admin" className="portal-mobile-brand">
            <span aria-hidden="true">W</span>
            Staff portal
          </Link>
          <FinderButton />
        </header>

        <PortalReleaseUtility />
        <main id="portal-main" tabIndex={-1}>
          <div className="portal-content">{children}</div>
        </main>
      </div>
    </div>
  );
}
