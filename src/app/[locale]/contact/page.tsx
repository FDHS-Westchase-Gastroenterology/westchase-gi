import type { Metadata } from "next";

import { AppointmentForm } from "@/components/patient/appointment/AppointmentForm";
import { HoursTable } from "@/components/patient/locations/HoursTable";
import { LocationCards } from "@/components/patient/locations/LocationCards";
import { LocationMaps } from "@/components/patient/locations/LocationMaps";
import { PageHero } from "@/components/patterns/PageHero";
import { Reveal } from "@/components/patterns/Reveal";
import { TextBand } from "@/components/patterns/TextBand";
import type { Locale } from "@/domains/practice/site";
import { getDictionary, isLocale } from "@/lib/patient-site/localization/i18n";
import { pageMetadata } from "@/lib/patient-site/metadata";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  // Locale lookup repeated across pages. jscpd:ignore-start
  const { locale: raw } = await params;
  // End of the repeat. jscpd:ignore-end
  const locale: Locale = isLocale(raw) ? raw : "en";
  const dict = getDictionary(locale);
  return pageMetadata(locale, "/contact", dict.meta.contact.title, dict.meta.contact.description);
}

export default async function ContactPage({ params }: Readonly<PageProps>) {
  const { locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : "en";
  const dict = getDictionary(locale);
  const t = dict.contact;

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
              <AppointmentForm locale={locale} dict={dict} />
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
