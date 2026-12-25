import type { StaffRole } from "@/platform/session/roles";
import { monthDay, monthDayYear, practiceDate, practiceTime } from "@/platform/time/week-calendar";

/* Staff access (issue #355, Figma St4): the words a row and the invite
   sheet use. Dates read in the practice's time zone, against the `now` the
   server rendered with, so the server and the browser print the same. */

/** The role's name on the page; `staff` is the front desk. Manager waits for #342. */
export const ROLE_NAMES = {
  staff: "Front desk",
  admin: "Admin",
} as const satisfies Record<StaffRole, string>;

/** What the role can do, under the invite sheet's role control. */
export const ROLE_REACH = {
  staff:
    "Works requests and the schedule, and books, moves and cancels appointments. Sees Settings but can't change them.",
  admin:
    "Everything the front desk does, and changes Settings: providers, hours, staff access and notifications.",
} as const satisfies Record<StaffRole, string>;

/** "Sep 24", with its year once that is not this one. */
function shortDate(iso: string, nowIso: string): string {
  return practiceDate(iso).slice(0, 4) === practiceDate(nowIso).slice(0, 4)
    ? monthDay(iso)
    : monthDayYear(iso);
}

/** "Today, 8:02 AM", "Yesterday", or "Sep 24". */
export function signedInLabel(iso: string, nowIso: string): string {
  const day = practiceDate(iso);
  if (day === practiceDate(nowIso)) return `Today, ${practiceTime(iso)}`;
  if (day === practiceDate(Date.parse(nowIso) - 86_400_000)) return "Yesterday";
  return shortDate(iso, nowIso);
}

/** "Invited Sep 24". */
export function invitedLabel(iso: string, nowIso: string): string {
  return `Invited ${shortDate(iso, nowIso)}`;
}
