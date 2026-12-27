import { cn } from "cn";
import Link from "next/link";

import { ArrowRight, ExternalLink } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import {
  resolveAppointmentFormLink,
  resolveHealowBookingUrl,
  resolveNewPatientPacketLinks,
} from "@/domains/practice/external-forms";
import { localePath, site } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { ContactChannels } from "@/site/components/appointment/ContactChannels";
import { FormChannelLink } from "@/site/components/navigation/FormChannelLink";
import type { Dictionary } from "@/site/localization/i18n";

interface AppointmentRequestPanelProps {
  locale: Locale;
  dict: Dictionary;
  /** One level under the heading the panel sits below. */
  heading?: "h2" | "h3";
}

/**
 * Every way to request an appointment. This site collects nothing itself: the
 * panel only links to the clinic's own channels, and the phone, the text line
 * and the patient portal are always there. A Server Component, because it
 * reads VERCEL_ENV and needs no script.
 */
export function AppointmentRequestPanel({
  locale,
  dict,
  heading: Heading = "h2",
}: Readonly<AppointmentRequestPanelProps>) {
  const p = dict.appointment.panel;
  const vercelEnv = process.env.VERCEL_ENV;
  const form = resolveAppointmentFormLink(locale, site.externalForms, vercelEnv);
  const bookingUrl = resolveHealowBookingUrl(site.externalForms);
  const packet = resolveNewPatientPacketLinks(locale, site.externalForms, vercelEnv);

  return (
    <div data-testid="appointment-request-panel" className="grid gap-6">
      {form === null ? null : (
        <section className="card p-7 sm:p-8">
          <Heading className="h3">{p.onlineHeading}</Heading>
          <p className="mt-3">{p.onlineBody}</p>
          <FormChannelLink
            href={form.href}
            isExternal={form.isExternal}
            data-slot="button"
            className={cn(
              buttonVariants({ variant: "amber", size: "lg" }),
              "mt-6 max-w-full whitespace-normal",
            )}
          >
            {p.onlineCta} <ExternalLink className="h-4.5 w-4.5" />
          </FormChannelLink>
          {form.isFallbackLanguage ? (
            <p className="mt-4 text-[0.95rem] font-semibold text-ink">
              {form.formLocale === "es" ? p.spanishFormNote : p.englishFormNote}
            </p>
          ) : null}
          {form.isPreviewPoc ? (
            <p className="mt-4 border-t border-line pt-4 text-[0.88rem] leading-snug text-muted-ink">
              {p.previewNote}
            </p>
          ) : null}
        </section>
      )}

      {bookingUrl === null ? null : (
        <section className="card p-7 sm:p-8">
          <Heading className="h3">{p.bookingHeading}</Heading>
          <p className="mt-3">{p.bookingBody}</p>
          <a
            href={bookingUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-slot="button"
            className={cn(buttonVariants(), "mt-6 max-w-full whitespace-normal")}
          >
            {p.bookingCta} <ExternalLink className="h-4 w-4" />
          </a>
        </section>
      )}

      <section className="card p-7 sm:p-8">
        <Heading className="h3">{p.directHeading}</Heading>
        <p className="mt-3 mb-6">{p.directBody}</p>
        <ContactChannels dict={dict} primary={form === null && bookingUrl === null} />
      </section>

      <div className="card-lined grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <section className="p-6">
          <Heading className="text-base font-extrabold text-ink">{p.existingHeading}</Heading>
          <p className="mt-2 mb-4 text-[0.95rem]">{p.existingBody}</p>
          <a
            href={site.links.portal}
            target="_blank"
            rel="noopener noreferrer"
            className="link-line text-[0.95rem]"
          >
            {dict.common.patientPortal} <ExternalLink className="h-4 w-4" />
          </a>
        </section>
        <section className="p-6">
          <Heading className="text-base font-extrabold text-ink">{p.newHeading}</Heading>
          <p className="mt-2 mb-4 text-[0.95rem]">
            {packet.preferredForNav === null ? p.newOfflineBody : p.newOnlineBody}
          </p>
          <Link href={localePath(locale, "/new-patients")} className="link-line text-[0.95rem]">
            {p.newCta} <ArrowRight className="h-4 w-4" />
          </Link>
        </section>
      </div>
    </div>
  );
}
