import { connection } from "next/server";

import { issueSubmission } from "@/domains/requests/server/submission";
import { AppointmentForm } from "@/site/components/appointment/AppointmentForm";
import { HoursTable } from "@/site/components/locations/HoursTable";
import { LocationCards } from "@/site/components/locations/LocationCards";
import { LocationMaps } from "@/site/components/locations/LocationMaps";
import { PageHero } from "@/site/components/patterns/PageHero";
import { Reveal } from "@/site/components/patterns/Reveal";
import { TextBand } from "@/site/components/patterns/TextBand";
import { metadataFor, readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";

export const generateMetadata = metadataFor("/contact", "contact");

export default async function ContactPage({ params }: Readonly<PageProps>) {
  // Each visit gets a form of its own, so this page is never built ahead or cached.
  await connection();
  const { locale, dict } = await readPage(params);
  const t = dict.contact;

  const submission = issueSubmission();

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      <section className="section">
        <div className="container-x">
          <h2 className="sr-only">{t.locationsHeading}</h2>
          <LocationCards locale={locale} dict={dict} />
        </div>
      </section>

      <section className="border-t border-[var(--color-line)] bg-[var(--color-mint)]">
        <div className="container-x section grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1fr_1.2fr]">
          <div className="lg:sticky lg:top-32">
            <HoursTable locale={locale} dict={dict} />
          </div>
          <div>
            <h2 className="h2 heading-tick">{t.formHeading}</h2>
            <div className="mt-7">
              <AppointmentForm locale={locale} dict={dict} submission={submission} />
            </div>
          </div>
        </div>
      </section>

      {/* The homepage's "Maps & Directions" tile lands here; back the
          label with live maps, not just address cards. */}
      <section className="border-t border-[var(--color-line)]">
        <div className="container-x section">
          <Reveal>
            <h2 className="h2 heading-tick">{dict.common.maps.heading}</h2>
            <p className="lead measure-sm mt-3 text-[var(--color-body)]">{dict.common.maps.lead}</p>
          </Reveal>
          <div className="mt-9">
            <LocationMaps locale={locale} dict={dict} />
          </div>
        </div>
      </section>

      <TextBand dict={dict} />
    </>
  );
}
