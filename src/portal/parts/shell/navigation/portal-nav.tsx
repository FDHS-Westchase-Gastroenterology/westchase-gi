"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { PanelLeft } from "@/design/icons";
import {
  Sidebar,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/design/ui/sidebar";

import { DestinationIcon } from "./destination-icon";
import { isRouteActive, NAV_ITEMS, SETTINGS_PANES } from "./destinations";
import type { Destination } from "./destinations";

/* The portal's index. The same destinations at every width: a column beside
   the canvas, a rail of icons below 1366px, and a bar on a phone whose last
   place is More (account-menu.tsx). It never trades its list for another
   page's: Settings keeps its panes in the page. */

const RAIL_QUERY = "(min-width: 60rem) and (max-width: 85.3125rem)";

const NAV_LABELS = {
  primary: "Portal sections",
  utility: "Settings and help",
  bar: "Portal sections",
} as const satisfies Record<keyof typeof NAV_ITEMS, string>;

function NavMenuItem({
  item,
  pathname,
  short,
}: Readonly<{ item: Destination; pathname: string; short: boolean }>) {
  const active = isRouteActive(pathname, item.href);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip={item.label}
        render={<Link href={item.href} />}
        aria-current={active ? "page" : undefined}
        className="portal-nav-link"
      >
        <DestinationIcon name={item.icon} className="portal-nav-icon" />
        <span className="portal-rail-label">{short ? (item.short ?? item.label) : item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function PortalNav({
  layout,
  children,
}: Readonly<{
  layout: keyof typeof NAV_ITEMS;
  /** What follows the links in the same list: the phone bar's More. */
  children?: ReactNode;
}>) {
  const pathname = usePathname();
  return (
    <nav aria-label={NAV_LABELS[layout]} className="portal-nav" data-layout={layout}>
      <SidebarMenu>
        {NAV_ITEMS[layout].map((item) => (
          <NavMenuItem key={item.href} item={item} pathname={pathname} short={layout === "bar"} />
        ))}
        {children === undefined ? null : <SidebarMenuItem>{children}</SidebarMenuItem>}
      </SidebarMenu>
    </nav>
  );
}

export function PortalSidebar({ children }: Readonly<{ children: ReactNode }>) {
  const pathname = usePathname();
  return (
    <SidebarProvider iconQuery={RAIL_QUERY} location={pathname}>
      <Sidebar
        id="portal-sidebar"
        className="portal-sidebar print-hide"
        aria-label="Portal workspace"
      >
        {children}
        <SidebarRail />
      </Sidebar>
    </SidebarProvider>
  );
}

/** The sidebar button: shows the full sidebar over the canvas, or hides it. */
export function SidebarToggle() {
  const { open } = useSidebar();
  const label = open ? "Hide sidebar" : "Show sidebar";
  return (
    <SidebarTrigger
      tooltip={label}
      className="portal-sidebar-toggle"
      aria-label={label}
      aria-controls="portal-sidebar"
    >
      <PanelLeft className="portal-nav-icon" />
    </SidebarTrigger>
  );
}

/** Settings' panes, as links under its title. */
export function SettingsTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="portal-tabs wgi-settings-tabs">
      <ul>
        {SETTINGS_PANES.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={isRouteActive(pathname, item.href) ? "page" : undefined}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Settings' title, which names the pane on screen to a screen reader. */
export function SettingsTitle({ id }: Readonly<{ id: string }>) {
  const pathname = usePathname();
  const pane = SETTINGS_PANES.find((item) => isRouteActive(pathname, item.href));
  return (
    <h1 id={id} className="portal-page-title" tabIndex={-1}>
      Settings
      {pane === undefined ? null : <span className="sr-only">: {pane.label}</span>}
    </h1>
  );
}
