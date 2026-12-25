import type { Metadata } from "next";
import Link from "next/link";

import { DocumentList } from "@/components/patient/content/DocumentList";
import { PageHero } from "@/components/patterns/PageHero";
import { Reveal } from "@/components/patterns/Reveal";
import { TextBand } from "@/components/patterns/TextBand";
import { ArrowRight, ExternalLink } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { localePath } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { getDictionary, isLocale } from "@/lib/patient-site/localization/i18n";
import { pageMetadata } from "@/lib/patient-site/metadata";
import { patientResources, professionalOrgs, patientEducation } from "@/lib/patient-site/resources";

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
    "/resources",
    dict.meta.resources.title,
    dict.meta.resources.description,
  );
}

export default async function ResourcesPage({ params }: Readonly<PageProps>) {
  const { locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : "en";
  const dict = getDictionary(locale);
  const t = dict.resources;

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      {/* Our own on-site education library (ported from the old site's
          17-topic library; ASGE's public hub remains the "more" pointer). */}
      <section className="section-sm">
        <div className="container-x">
          <Reveal className="card-lined flex flex-wrap items-center justify-between gap-6 bg-[var(--color-mint)] p-7 sm:p-8">
            <div className="max-w-xl">
              <h2 className="h3">{t.educationHeading}</h2>
              <p className="mt-2 text-[var(--color-body)]">{t.educationBody}</p>
            </div>
            <Link
              href={localePath(locale, "/patient-education")}
              data-slot="button"
              className={buttonVariants()}
            >
              {t.educationCta} <ArrowRight className="h-4 w-4" />
            </Link>
          </Reveal>

          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <p className="text-[0.95rem] text-[var(--color-body)]">
              <span className="font-extrabold text-[var(--color-ink)]">{t.asgeHeading}:</span>{" "}
              {t.asgeBody}
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <a
                href={patientEducation.conditionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="link-plain inline-flex items-center gap-1.5 text-[0.95rem]"
              >
                {t.educationCtaConditions} <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <a
                href={patientEducation.proceduresUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="link-plain inline-flex items-center gap-1.5 text-[0.95rem]"
              >
                {t.educationCtaProcedures} <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Topic organizations (the old Links page, with dead URLs repaired). */}
      <section className="section-sm">
        <div className="container-x">
          <h2 className="h2 heading-tick">{t.orgsHeading}</h2>
          <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {patientResources.map((r) => (
              <div key={r.url}>
                <dt className="font-extrabold text-[var(--color-ink)]">{r.topic[locale]}</dt>
                <dd className="mt-1.5">
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="link-plain inline-flex items-center gap-1.5"
                  >
                    {r.org} <ExternalLink className="h-3.5 w-3.5 flex-none" />
                  </a>
                  <p className="mt-1.5 text-[0.95rem] text-[var(--color-body)]">
                    {r.description[locale]}
                  </p>
                </dd>
              </div>
            ))}
          </dl>

          <h2 className="h3 mt-14">{t.professionalHeading}</h2>
          <ul className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
            {professionalOrgs.map((org) => (
              <li key={org.url}>
                <a
                  href={org.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link-plain inline-flex items-center gap-1.5"
                >
                  {org.name} <ExternalLink className="h-3.5 w-3.5 flex-none" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Disease information sheets (16 honest slots until PDFs arrive). */}
      <section className="border-t border-[var(--color-line)] bg-[var(--color-mint)]">
        <div className="container-x section-sm">
          <h2 className="h2 heading-tick">{t.sheetsHeading}</h2>
          <p className="measure mt-3 text-[var(--color-body)]">{t.sheetsIntro}</p>
          <div className="mt-7">
            <DocumentList category="disease-info" locale={locale} dict={dict} />
          </div>
        </div>
      </section>

      <TextBand dict={dict} />
    </>
  );
}
