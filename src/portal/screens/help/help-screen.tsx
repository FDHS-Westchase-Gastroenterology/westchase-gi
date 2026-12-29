import Link from "next/link";

import { Button } from "@/design/ui/button";
import { Kbd, KbdGroup } from "@/design/ui/kbd";
import { site } from "@/domains/practice/site";
import { TOUR_LABELS, TOUR_SUMMARIES } from "@/domains/staff/contract/tours";
import { startTourAction } from "@/domains/staff/tour-actions";
import { WEBSITE_MAINTAINERS_HREF } from "@/domains/website/contract/website-custody";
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

function TourCard({ role }: Readonly<{ role: StaffRole }>) {
  const tours = toursForRole(role);
  const both = tours.length > 1;
  return (
    <section className="wgi-help-tour" aria-labelledby="help-tour-heading" data-testid="help-tour">
      <p className="wgi-help-eyebrow">New to the portal</p>
      <h2 id="help-tour-heading" className="wgi-help-tour-title">
        Take the two-minute tour
      </h2>
      <p className="wgi-help-tour-body">
        Four tips for your role, shown where you work. Leave at any point and pick it up here.
      </p>
      <div className="wgi-help-tour-starts">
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
              <p id={`help-tour-${tour}`} className="wgi-help-tour-summary">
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
      className="wgi-help-card"
      aria-labelledby="something-wrong-heading"
      data-testid="help-something-wrong"
    >
      <h2 id="something-wrong-heading" className="wgi-help-card-title">
        If something looks wrong
      </h2>
      <p>
        A request missing from Home, a wrong office hour on the website, or an email that stopped
        arriving: tell a website maintainer what you expected to see.
      </p>
      <p>
        If the portal will not load, call or text the office line first: {site.phone.display} or
        text {site.textLine.display}.
      </p>
      {/* It used to link to this card itself. Settings names the people to tell. */}
      <Link
        href={WEBSITE_MAINTAINERS_HREF}
        className="wgi-help-link"
        data-testid="help-website-maintainers"
      >
        See who maintains the website ›
      </Link>
    </section>
  );
}

function KeyboardCard() {
  return (
    <section className="wgi-help-card" aria-labelledby="help-keys-heading">
      <h2 id="help-keys-heading" className="wgi-help-card-title">
        Keyboard
      </h2>
      <dl className="wgi-help-keys">
        {HELP_SHORTCUTS.map((shortcut) => (
          <div key={shortcut.help}>
            <dt>
              <KbdGroup aria-hidden="true">
                {shortcut.keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </KbdGroup>
              <span className="sr-only">{spokenKeys(shortcut.keys)}</span>
            </dt>
            <dd>{shortcut.help}</dd>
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
