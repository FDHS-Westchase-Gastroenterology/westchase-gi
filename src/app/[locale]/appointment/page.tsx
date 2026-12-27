import Link from "next/link";

import { ArrowRight, MapPin } from "@/design/icons";
import { directionsUrl, localePath, site } from "@/domains/practice/site";
import { AppointmentRequestPanel } from "@/site/components/appointment/AppointmentRequestPanel";
import { HoursTable } from "@/site/components/locations/HoursTable";
import { PageHero } from "@/site/components/patterns/PageHero";
import { metadataFor, readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";

export const generateMetadata = metadataFor("/appointment", "appointment");

export default async function AppointmentPage({ params }: Readonly<PageProps>) {
  const { locale, dict } = await readPage(params);
  const t = dict.appointment;

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      <section className="section">
        <div className="container-x grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1.25fr_1fr]">
          <AppointmentRequestPanel locale={locale} dict={dict} />
          <aside className="grid gap-6 lg:sticky lg:top-32">
            <HoursTable locale={locale} dict={dict} />
            <div className="card bg-navy p-7 text-on-dark">
              <h2 className="h3 text-on-dark">{dict.contact.locationsHeading}</h2>
              <ul className="mt-5 grid gap-5">
                {site.locations.map((location) => (
                  <li key={location.id} className="flex items-start gap-2.5">
                    <MapPin className="mt-1 h-4 w-4 flex-none text-amber" />
                    <a
                      href={directionsUrl(location.mapsQuery)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-on-dark-muted transition-colors hover:text-on-dark"
                    >
                      <span className="block font-bold text-on-dark">{location.name[locale]}</span>
                      <span className="bidi-ltr">
                        {location.street}, {location.city}, {location.region} {location.postal}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
              <Link
                href={localePath(locale, "/procedure-prep")}
                className="mt-6 flex items-center justify-between gap-3 border-t border-line-dark pt-5 text-on-dark-muted transition-colors hover:text-on-dark"
              >
                <span>
                  <span className="block font-bold text-on-dark">{dict.home.tiles.prep.title}</span>
                  {dict.home.tiles.prep.sub}
                </span>
                <ArrowRight className="h-4 w-4 flex-none text-amber" />
              </Link>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
