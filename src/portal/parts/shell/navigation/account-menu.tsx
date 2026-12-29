"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { startTransition, useState } from "react";
import type { ReactNode } from "react";

import { Ellipsis, Menu as MenuIcon } from "@/design/icons";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@/design/ui/menu";
import { logoutAction } from "@/domains/staff/sign-in-actions";
import type { PortalSessionUser } from "@/platform/session/auth";
import { initialsOf } from "@/platform/text/names";

import { DestinationIcon } from "./destination-icon";
import { isRouteActive, MORE_ITEMS } from "./destinations";

/* Who is signed in, and the way out. In the column it is the account at the
   foot; on a phone it is More, the bar's last place, which also holds every
   destination the bar has no room for, so nothing is out of reach there.

   `children` is the panel of a plain <details> with the sign-out form in it,
   which the server sends and which works before this script does. The menu
   takes its place once it can, unless someone is already using it: then it
   waits for the panel to close. */

type Session = Pick<PortalSessionUser, "displayName" | "email" | "role">;

const ROW = "min-h-11 text-[0.9375rem]";

function signOut() {
  startTransition(logoutAction);
}

function Leave() {
  return (
    <>
      <MenuItem className={ROW} render={<Link href="/" prefetch={false} />}>
        View website
      </MenuItem>
      <MenuItem className={ROW} onSelect={signOut}>
        Sign out
      </MenuItem>
    </>
  );
}

function AccountFace({ session }: Readonly<{ session: Session }>) {
  return (
    <>
      <span className="portal-account-initials" aria-hidden="true">
        {initialsOf(session.displayName)}
      </span>
      <span className="portal-account-who portal-rail-hidden">
        <span data-testid="session-user">{session.displayName}</span>
        <small>{session.role}</small>
      </span>
      <Ellipsis aria-hidden="true" />
    </>
  );
}

function MoreFace() {
  return (
    <>
      <MenuIcon className="portal-nav-icon" />
      More
    </>
  );
}

export function AccountMenu({
  session,
  variant,
  children,
}: Readonly<{
  session: Session;
  variant: "account" | "more";
  children: ReactNode;
}>) {
  const [ready, setReady] = useState(false);
  const pathname = usePathname();
  const more = variant === "more";
  const triggerClass = more ? "portal-nav-link" : "portal-account-trigger";
  const face = more ? <MoreFace /> : <AccountFace session={session} />;
  const label = more ? undefined : `Account: ${session.displayName}`;

  if (!ready) {
    return (
      <details
        ref={(node) => {
          if (node !== null && !node.open && !node.contains(document.activeElement)) setReady(true);
        }}
        className={more ? "portal-more" : "portal-account"}
        onToggle={(event) => {
          if (!event.currentTarget.open) setReady(true);
        }}
      >
        <summary className={triggerClass} aria-label={label}>
          {face}
        </summary>
        {children}
      </details>
    );
  }

  const menu = (
    <Menu>
      <MenuTrigger
        className={triggerClass}
        aria-label={label}
        data-active={
          more && MORE_ITEMS.some((item) => isRouteActive(pathname, item.href)) ? "" : undefined
        }
      >
        {face}
      </MenuTrigger>
      <MenuContent
        side="top"
        align={more ? "end" : "start"}
        className="w-[min(17rem,calc(100vw-1rem))]"
      >
        <MenuGroup>
          <MenuGroupLabel className="flex flex-col gap-0.5 py-2">
            <strong className="text-[0.9375rem] text-ink">{session.displayName}</strong>
            <span data-testid="session-email" className="truncate">
              {session.email}
            </span>
          </MenuGroupLabel>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          {more
            ? MORE_ITEMS.map((item) => (
                <MenuItem key={item.href} className={ROW} render={<Link href={item.href} />}>
                  <DestinationIcon name={item.icon} className="size-4 text-muted-ink" />
                  {item.label}
                </MenuItem>
              ))
            : null}
          {more ? <MenuSeparator /> : null}
          <Leave />
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
  return more ? menu : <div className="portal-account">{menu}</div>;
}
