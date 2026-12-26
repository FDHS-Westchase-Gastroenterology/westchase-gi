"use client";

import Link from "next/link";
import { startTransition, useState } from "react";
import type { ReactNode } from "react";

import { Users } from "@/design/icons";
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

const ROW = "min-h-11 rounded-[8px] px-2.5 text-[0.9rem] font-bold text-body";

/* The phone header's account menu. `children` is the panel of a plain
   <details> with the sign-out form in it, which the server sends and which
   works before this script does. The menu takes its place once it can, unless
   someone is already using it: then it waits for the panel to close. */
export function AccountMenu({
  session,
  children,
}: Readonly<{
  session: Pick<PortalSessionUser, "displayName" | "role">;
  children: ReactNode;
}>) {
  const [ready, setReady] = useState(false);

  if (!ready) {
    return (
      <details
        ref={(node) => {
          if (node !== null && !node.open && !node.contains(document.activeElement)) setReady(true);
        }}
        className="portal-account-menu"
        onToggle={(event) => {
          if (!event.currentTarget.open) setReady(true);
        }}
      >
        <summary className="portal-account-trigger">
          <Users className="h-5 w-5" />
          <span className="sr-only">Open account menu</span>
        </summary>
        {children}
      </details>
    );
  }

  return (
    <Menu>
      <MenuTrigger className="portal-account-trigger" aria-label="Open account menu">
        <Users className="h-5 w-5" />
      </MenuTrigger>
      <MenuContent align="end" className="w-[min(18rem,calc(100vw-2rem))]">
        <MenuGroup>
          <MenuGroupLabel className="flex flex-col gap-0.5 py-2 text-[0.82rem]">
            <strong className="text-base text-ink">{session.displayName}</strong>
            <span className="capitalize">{session.role}</span>
          </MenuGroupLabel>
          <MenuSeparator />
          <MenuItem className={ROW} render={<Link href="/admin/audit" />}>
            Activity log
          </MenuItem>
          <MenuItem className={ROW} render={<Link href="/" prefetch={false} />}>
            View website
          </MenuItem>
          <MenuItem
            className={ROW}
            onSelect={() => {
              startTransition(logoutAction);
            }}
          >
            Sign out
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
