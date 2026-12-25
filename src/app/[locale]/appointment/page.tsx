import type { Metadata } from "next";

import { AppointmentForm } from "@/components/patient/appointment/AppointmentForm";
import { HoursTable } from "@/components/patient/locations/HoursTable";
import { PageHero } from "@/components/patterns/PageHero";
import { MessageSquare, Phone } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { site } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { getDictionary, isLocale } from "@/lib/patient-site/localization/i18n";
import { pageMetadata } from "@/lib/patient-site/metadata";

// Props and metadata signature repeated across pages. jscpd:ignore-start
interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  // End of the repeat. jscpd:ignore-end
  const { locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : "en";
  const dict = getDictionary(locale);
  return pageMetadata(
    locale,
    "/appointment",
    dict.meta.appointment.title,
    dict.meta.appointment.description,
  );
}

export default async function AppointmentPage({ params }: Readonly<PageProps>) {
  const { locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : "en";
  const dict = getDictionary(locale);
  const t = dict.appointment;

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      <section className="section">
        <div className="container-x grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1.25fr_1fr]">
          <AppointmentForm locale={locale} dict={dict} />
          <aside className="grid gap-6 lg:sticky lg:top-32">
            <div className="card bg-[var(--color-navy)] p-7 text-[var(--color-on-dark)]">
              <h2 className="h3 text-[var(--color-on-dark)]">{dict.common.textBand.heading}</h2>
              <p className="mt-3 text-[var(--color-on-dark-muted)]">{dict.common.textBand.body}</p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a
                  href={site.textLine.href}
                  data-slot="button"
                  className={buttonVariants({ variant: "amber" })}
                >
                  <MessageSquare className="h-4 w-4" /> {dict.common.textUs}
                </a>
                <a
                  href={site.phone.href}
                  data-slot="button"
                  className={buttonVariants({ variant: "ghost-light" })}
                >
                  <Phone className="h-4 w-4" /> {dict.common.callUs}
                </a>
              </div>
            </div>
            <HoursTable locale={locale} dict={dict} />
          </aside>
        </div>
      </section>
    </>
  );
}
