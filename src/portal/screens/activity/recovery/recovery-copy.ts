import type {
  RecoveryEntry,
  RecoveryKind,
  RecoveryLink,
} from "@/domains/activity/contract/recovery";
import { formatReceived } from "@/domains/requests/contract/format";

/* What an administrator reads about each kind of case: what happened, what is known for certain,
   and what they can do about it. */

interface CaseCopy {
  readonly title: string;
  /** The last state that was verified. */
  readonly known: string;
  readonly next: string;
}

export const CASE_COPY = {
  command_unsaved: {
    title: "A change was cut off",
    known: "Checked: nothing of it was saved.",
    next: "Ask the person who made it to look whether it is there by now, and to make it again if not. Then mark this as reviewed.",
  },
  duplicate_receipt: {
    title: "One change was recorded twice",
    known: "Both records are kept as they were stored.",
    next: "Compare the two in the Technical record with your website maintainer, then mark this as reviewed.",
  },
  missing_evidence: {
    title: "A change has no record of who made it",
    known: "The change itself is saved.",
    next: "Look at the record and ask your website maintainer how it changed, then mark this as reviewed.",
  },
  visits_overlap: {
    title: "Two visits hold the same time",
    known: "Both visits are booked. Neither was changed.",
    next: "Open the day and move or cancel one of them.",
  },
  visit_time_unheld: {
    title: "A visit and the calendar disagree",
    known: "The time that is held is not the time of a booked visit. Nothing was changed.",
    next: "Don’t book around this time. Ask your website maintainer to look at it.",
  },
  request_link_broken: {
    title: "A request and its visit disagree",
    known: "Both are kept as they were stored.",
    next: "Open both. Confirm the time with the patient before changing either.",
  },
  record_unreadable: {
    title: "A record can’t be read",
    known: "It is kept as it was stored, and the portal leaves it alone.",
    next: "Ask your website maintainer to look at it.",
  },
  account_change_open: {
    title: "A staff account change hasn’t finished",
    known: "It was asked for and has not been confirmed.",
    next: "Open Staff to see where the account stands. Don’t ask for the change again.",
  },
  website_change_open: {
    title: "A website access change isn’t confirmed",
    known: "GitHub did not say whether it went through.",
    next: "Open Software and choose Check again.",
  },
} as const satisfies Record<RecoveryKind, CaseCopy>;

const FAMILIES: Readonly<Partial<Record<string, string>>> = {
  billing: "Billing",
  clinical: "Clinical records",
  intake: "A request from the website",
  maintainers: "Website access",
  "own-account": "Own account",
  patient: "Patient details",
  recipients: "Notification recipients",
  "recipient-test": "A test email",
  request: "A request",
  "request-note": "A note on a request",
  scheduling: "Appointments or scheduling settings",
  staff: "Staff accounts",
  "staff-request": "A request added by staff",
};

/** Who and what it is about, as far as that is known. */
export const subjectOf = ({
  family,
  who,
}: Pick<RecoveryEntry, "family" | "who">): string | null => {
  const parts = [family === null ? null : (FAMILIES[family] ?? null), who];
  const known = parts.filter((part) => part !== null);
  return known.length === 0 ? null : known.join(" · ");
};

const LINK_LABEL = {
  day: "Open the day",
  request: "Open the request",
  patient: "Open the patient",
  staff: "Open Staff",
  software: "Open Software",
} as const satisfies Record<RecoveryLink["to"], string>;

const hrefOf = ({ to, id }: RecoveryLink): string | null => {
  if (to === "staff") return "/admin/settings/staff";
  if (to === "software") return "/admin/settings/software";
  if (id === null) return null;
  const params =
    to === "day"
      ? new URLSearchParams({ view: "day", date: id })
      : new URLSearchParams({ [to]: id });
  return `/admin/schedule?${params.toString()}`;
};

/** The places to look, numbered when several are of one kind. */
export function linksTo(
  links: readonly RecoveryLink[],
): readonly { href: string; label: string }[] {
  return links.flatMap((link, index) => {
    const href = hrefOf(link);
    if (href === null) return [];
    const alike = links.filter(({ to }) => to === link.to).length;
    const before = links.slice(0, index).filter(({ to }) => to === link.to).length;
    const label = LINK_LABEL[link.to];
    return [{ href, label: alike > 1 ? `${label} (${before + 1} of ${alike})` : label }];
  });
}

export const resolutionOf = ({ closed }: Pick<RecoveryEntry, "closed">): string | null => {
  if (closed === null) return null;
  const at = formatReceived(closed.at, true);
  return closed.by === null
    ? `Resolved: found in order again ${at}`
    : `Reviewed by ${closed.by} ${at}`;
};
