"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useSyncExternalStore } from "react";
import type { ComponentType, ReactNode } from "react";

import {
  Activity,
  Calendar,
  ChevronLeft,
  CircleHelp,
  ClipboardCheck,
  Download,
  FileText,
  Home,
  Mail,
  MapPin,
  PanelLeft,
  Settings,
  User,
  Users,
} from "@/design/icons";
import {
  Sidebar,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@/design/ui/sidebar";

/* Portal navigation, desktop sidebar rail, and the Settings window's pane
   list (issues #327, #343, #351, #352, #357, #360). */

interface NavLinkItem {
  readonly href: string;
  readonly label: string;
  readonly icon: ComponentType<{ readonly className?: string }>;
}

const HOME: NavLinkItem = { href: "/admin", label: "Home", icon: Home };
const SCHEDULE: NavLinkItem = { href: "/admin/schedule", label: "Schedule", icon: Calendar };
const ACTIVITY: NavLinkItem = { href: "/admin/audit", label: "Activity log", icon: Activity };
const FLYERS: NavLinkItem = {
  href: "/admin/review-flyers",
  label: "Review flyers",
  icon: FileText,
};
const SETTINGS: NavLinkItem = { href: "/admin/settings", label: "Settings", icon: Settings };
const HELP: NavLinkItem = { href: "/admin/help", label: "Help", icon: CircleHelp };

const NAV_ITEMS = {
  sidebar: [HOME, SCHEDULE, ACTIVITY],
  bar: [HOME, SCHEDULE, SETTINGS, HELP],
} as const satisfies Record<string, readonly NavLinkItem[]>;

const SIDEBAR_GROUPS = [
  { id: "portal-nav-materials", label: "Patient materials", items: [FLYERS] },
] as const;

const SETTINGS_ROOT = "/admin/settings";
const SETTINGS_GROUPS: readonly {
  readonly label: string;
  readonly items: readonly NavLinkItem[];
}[] = [
  {
    label: "Schedule",
    items: [
      { href: "/admin/settings/providers", label: "Providers", icon: Users },
      {
        href: "/admin/settings/appointment-types",
        label: "Appointment types",
        icon: ClipboardCheck,
      },
      { href: "/admin/settings/locations", label: "Locations", icon: MapPin },
    ],
  },
  {
    label: "Practice",
    items: [
      { href: "/admin/settings/staff", label: "Staff access", icon: User },
      { href: "/admin/settings/notifications", label: "Notifications", icon: Mail },
    ],
  },
  {
    label: "About",
    items: [{ href: "/admin/settings/software", label: "Software", icon: Download }],
  },
];
const SETTINGS_PANES = SETTINGS_GROUPS.flatMap((group) => group.items);

const RAIL_QUERY = "(min-width: 60rem) and (max-width: 85.3125rem)";
const RETURN_KEY = "wgi:settings-return";

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function inSettings(pathname: string): boolean {
  return isRouteActive(pathname, SETTINGS_ROOT);
}

function subscribeNothing() {
  return () => undefined;
}

function readSettingsReturn(): string {
  const stored = window.sessionStorage.getItem(RETURN_KEY);
  return stored?.startsWith("/admin") === true && !inSettings(stored.split("?")[0] ?? "")
    ? stored
    : "/admin";
}

function NavMenuItem({ item, pathname }: Readonly<{ item: NavLinkItem; pathname: string }>) {
  const active = isRouteActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip={item.label}
        render={<Link href={item.href} />}
        aria-current={active ? "page" : undefined}
        className="portal-nav-link"
      >
        <Icon className="portal-nav-icon" />
        <span className="portal-rail-label">{item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function SettingsNav({ pathname }: Readonly<{ pathname: string }>) {
  const back = useSyncExternalStore(subscribeNothing, readSettingsReturn, () => "/admin");

  return (
    <nav
      aria-label="Settings"
      className="portal-primary-nav portal-settings-nav"
      data-layout="sidebar"
    >
      <SidebarMenuButton
        tooltip="Leave Settings"
        render={<Link href={back} />}
        aria-label="Leave Settings"
        className="portal-settings-back"
      >
        <ChevronLeft className="portal-settings-back-icon" />
        <span className="portal-rail-label">Settings</span>
      </SidebarMenuButton>
      {SETTINGS_GROUPS.map((group, index) => {
        const labelId = `settings-group-${group.label.toLowerCase()}`;
        return (
          <Fragment key={group.label}>
            {index > 0 ? <SidebarSeparator className="portal-settings-separator" /> : null}
            <SidebarGroup className="portal-settings-group">
              <SidebarGroupLabel id={labelId} className="portal-settings-group-label">
                {group.label}
              </SidebarGroupLabel>
              <SidebarMenu aria-labelledby={labelId}>
                {group.items.map((item) => (
                  <NavMenuItem key={item.href} item={item} pathname={pathname} />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </Fragment>
        );
      })}
    </nav>
  );
}

export function PortalNav({ layout }: Readonly<{ layout: keyof typeof NAV_ITEMS }>) {
  const pathname = usePathname();
  if (layout === "sidebar" && inSettings(pathname)) return <SettingsNav pathname={pathname} />;

  return (
    <nav aria-label="Portal sections" className="portal-primary-nav" data-layout={layout}>
      <SidebarMenu>
        {NAV_ITEMS[layout].map((item) => (
          <NavMenuItem key={item.href} item={item} pathname={pathname} />
        ))}
      </SidebarMenu>
      {layout === "sidebar"
        ? SIDEBAR_GROUPS.map((group) => (
            <SidebarGroup key={group.id} className="portal-nav-group">
              <SidebarGroupLabel id={group.id} className="portal-nav-group-label">
                {group.label}
              </SidebarGroupLabel>
              <SidebarMenu aria-labelledby={group.id}>
                {group.items.map((item) => (
                  <NavMenuItem key={item.href} item={item} pathname={pathname} />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))
        : null}
    </nav>
  );
}

export function PortalAccountLinks() {
  const pathname = usePathname();
  return [SETTINGS, HELP].map((item) => {
    const Icon = item.icon;
    const active = isRouteActive(pathname, item.href);
    return (
      <SidebarMenuButton
        key={item.href}
        isActive={active}
        tooltip={item.label}
        render={<Link href={item.href} />}
        aria-current={active ? "page" : undefined}
      >
        <Icon className="h-4 w-4" />
        <span className="portal-rail-label">{item.label}</span>
      </SidebarMenuButton>
    );
  });
}

export function PortalSidebar({ children }: Readonly<{ children: ReactNode }>) {
  const pathname = usePathname();
  const here = inSettings(pathname);

  /* Remembers the page a link into Settings is followed from. */
  useEffect(() => {
    if (here) return undefined;
    function remember(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (link === null || !inSettings(new URL(link.href).pathname)) return;
      window.sessionStorage.setItem(
        RETURN_KEY,
        `${window.location.pathname}${window.location.search}`,
      );
    }
    document.addEventListener("click", remember, true);
    return () => {
      document.removeEventListener("click", remember, true);
    };
  }, [here]);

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
      <PanelLeft className="h-5 w-5" />
    </SidebarTrigger>
  );
}

/* Below 60rem the phone bar keeps its destinations, so Settings' panes sit in a row of links. */
export function SettingsPaneLinks() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="portal-settings-panes">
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
