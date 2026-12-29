/* Where the portal goes. One list, so the column, the rail, the phone bar
   and More never name a destination differently or leave one out. It holds
   no drawing (destination-icon.tsx has the glyphs), so a test can read it
   (test/unit/portal/portal-destinations.test.ts). */

export type DestinationGlyph = "home" | "schedule" | "activity" | "flyers" | "settings" | "help";

export interface Destination {
  readonly href: string;
  readonly label: string;
  /** The label where the full one does not fit: the phone bar. */
  readonly short?: string;
  readonly icon: DestinationGlyph;
}

const HOME: Destination = { href: "/admin", label: "Home", icon: "home" };
const SCHEDULE: Destination = { href: "/admin/schedule", label: "Schedule", icon: "schedule" };
const ACTIVITY: Destination = {
  href: "/admin/audit",
  label: "Activity log",
  short: "Activity",
  icon: "activity",
};
const FLYERS: Destination = {
  href: "/admin/review-flyers",
  label: "Review flyers",
  icon: "flyers",
};
const SETTINGS: Destination = { href: "/admin/settings", label: "Settings", icon: "settings" };
const HELP: Destination = { href: "/admin/help", label: "Help", icon: "help" };

export const NAV_ITEMS = {
  /** The work pages, in the column and the rail. */
  primary: [HOME, SCHEDULE, ACTIVITY, FLYERS],
  /** What the column keeps at its foot. */
  utility: [SETTINGS, HELP],
  /** The phone bar, whose fourth place is More. */
  bar: [HOME, SCHEDULE, ACTIVITY],
} as const satisfies Record<string, readonly Destination[]>;

/** What the phone bar's More holds: every destination the bar has no place for. */
export const MORE_ITEMS: readonly Destination[] = [FLYERS, SETTINGS, HELP];

export const SETTINGS_PANES: readonly Pick<Destination, "href" | "label">[] = [
  { href: "/admin/settings/providers", label: "Providers" },
  { href: "/admin/settings/appointment-types", label: "Appointment types" },
  { href: "/admin/settings/locations", label: "Locations" },
  { href: "/admin/settings/staff", label: "Staff access" },
  { href: "/admin/settings/notifications", label: "Notifications" },
  { href: "/admin/settings/software", label: "Software" },
];

/** Whether `pathname` is the destination at `href`, or a page under it. */
export function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}
