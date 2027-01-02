import Link from "next/link";

import { Button } from "@/design/ui/button";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { site } from "@/domains/practice/site";
import { startTourAction } from "@/domains/staff/actions";
import { TOUR_LABELS, TOUR_SUMMARIES } from "@/domains/staff/contract/tours";
import { WEBSITE_CHANGE_HREF } from "@/domains/website/contract/website-custody";
import type { StaffRole } from "@/platform/session/roles";
import { toursForRole } from "@/platform/session/tours";
import type { StaffTour } from "@/platform/session/tours";
import { HELP_SHORTCUTS, spokenKeys } from "@/portal/parts/shell/schedule-shortcut-list";

import { HelpContent } from "./help-content";

/* Help (issue #358, Figma U4): the topics, grouped by task, with three
   cards beside them. The page is open to every signed-in account; the
   Practice settings group and the admin tour are an admin's. The topics
   are the client's, for search and for opening one in place; the cards
   are rendered here, where the role is known. */

const HELP_CARD =
  "flex scroll-mt-6 flex-col items-start gap-2 rounded-2xl border border-wgi-rule bg-white p-[1.375rem] text-[0.875rem] leading-[1.45] text-wgi-muted";

function TourCard({ role }: Readonly<{ role: StaffRole }>) {
  const tours = toursForRole(role);
  const both = tours.length > 1;
  return (
    <section
      className="flex flex-col gap-1.5 rounded-2xl bg-navy-900 p-[1.375rem] text-white/84"
      aria-labelledby="help-tour-heading"
      data-testid="help-tour"
    >
      <p className="text-[0.6875rem] leading-[1.2] font-bold tracking-[0.66px] text-white/70 uppercase">
        New to the portal
      </p>
      <h2 id="help-tour-heading" className="text-[1.25rem] leading-[1.3] font-bold text-white">
        Take the two-minute tour
      </h2>
      <p className="text-[0.875rem] leading-[1.45]">
        Four tips for your role, shown where you work. Leave at any point and pick it up here.
      </p>
      <div className="wgi-help-tour-starts mt-3 flex flex-col gap-3">
        {tours.map((tour: StaffTour, place) => (
          <form key={tour} action={startTourAction.bind(null, tour)}>
            <Button
              type="submit"
              data-testid={`help-start-${tour}`}
              data-tone={place === 0 ? "primary" : "quiet"}
              aria-describedby={both ? `help-tour-${tour}` : undefined}
              variant={place === 0 ? "outline" : "ghost-light"}
              size="sm"
              className="text-[0.98rem] leading-none"
            >
              {both ? `Start the ${TOUR_LABELS[tour].toLowerCase()}` : "Start the tour"}
            </Button>
            {both ? (
              <p
                id={`help-tour-${tour}`}
                className="mt-1.5 text-[0.8125rem] leading-[1.4] text-white/70"
              >
                {TOUR_SUMMARIES[tour]}
              </p>
            ) : null}
          </form>
        ))}
      </div>
    </section>
  );
}

function SomethingWrongCard() {
  return (
    <section
      id="something-wrong"
      className={HELP_CARD}
      aria-labelledby="website-changes"
      data-testid="help-something-wrong"
    >
      <h2 id="website-changes" className="text-base font-bold text-wgi-name">
        If something looks wrong
      </h2>
      <p>
        A request missing from Home, a wrong office hour on the website, or an email that stopped
        arriving: tell the website maintainer and include what you expected to see.
      </p>
      <p>
        If the portal will not load, call or text the office line first: {site.phone.display} or
        text {site.textLine.display}.
      </p>
      <Link
        href={WEBSITE_CHANGE_HREF}
        className="rounded-[4px] text-[0.875rem] font-medium text-wgi-link underline-offset-[2px] hover:underline"
        data-testid="help-website-change"
      >
        Request a website change ›
      </Link>
    </section>
  );
}

function KeyboardCard() {
  return (
    <section className={HELP_CARD} aria-labelledby="help-keys-heading">
      <h2 id="help-keys-heading" className="text-base font-bold text-wgi-name">
        Keyboard
      </h2>
      <dl className="mt-1 flex flex-col gap-2.5">
        {HELP_SHORTCUTS.map((shortcut) => (
          <div key={shortcut.help} className="flex items-center gap-3">
            <dt>
              <KbdGroup aria-hidden="true">
                {shortcut.keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </KbdGroup>
              <span className="sr-only">{spokenKeys(shortcut.keys)}</span>
            </dt>
            <dd className="text-wgi-name">{shortcut.help}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function HelpScreen({ role }: Readonly<{ role: StaffRole }>) {
  return (
    <HelpContent role={role}>
      <TourCard role={role} />
      <SomethingWrongCard />
      <KeyboardCard />
    </HelpContent>
  );
}
