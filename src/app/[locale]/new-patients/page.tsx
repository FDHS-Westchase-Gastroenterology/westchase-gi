import { cn } from "cn";

import { ExternalLink, FileText } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { resolveNewPatientPacketLinks } from "@/domains/practice/external-forms";
import { site } from "@/domains/practice/site";
import { ContactChannels } from "@/site/components/appointment/ContactChannels";
import { DocumentList } from "@/site/components/content/DocumentList";
import { LocationMaps } from "@/site/components/locations/LocationMaps";
import { FormChannelLink } from "@/site/components/navigation/FormChannelLink";
import { PageHero } from "@/site/components/patterns/PageHero";
import { Reveal } from "@/site/components/patterns/Reveal";
import { TextBand } from "@/site/components/patterns/TextBand";
import { metadataFor, readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";

export const generateMetadata = metadataFor("/new-patients", "newPatients");

export default async function NewPatientsPage({ params }: Readonly<PageProps>) {
  const { locale, dict } = await readPage(params);
  const t = dict.newPatients;
  const { en, es } = resolveNewPatientPacketLinks(
    locale,
    site.externalForms,
    process.env.VERCEL_ENV,
  );
  const packets = [en, es].filter((packet) => packet !== null);

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      {/* Forms: the online packet leads when the clinic has one; without it,
          the phone, the text line and the front desk do. Printable forms are
          honest slots until the practice supplies current PDFs. */}
      <section className="section">
        <div className="container-x grid items-start gap-x-14 gap-y-12 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <Reveal>
              <h2 className="h2 heading-tick">{t.formsHeading}</h2>
              {packets.length === 0 ? null : <p className="measure-sm mt-4">{t.formsIntro}</p>}
            </Reveal>
            {packets.length === 0 ? (
              <div className="card mt-6 p-6">
                <p className="mb-5">{t.formsDisabled}</p>
                <ContactChannels dict={dict} primary />
              </div>
            ) : (
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {packets.map(({ href, formLocale, isExternal }) => (
                  <FormChannelLink
                    key={formLocale}
                    href={href}
                    isExternal={isExternal}
                    data-slot="button"
                    className={cn(
                      buttonVariants(),
                      "justify-between text-start leading-tight whitespace-normal",
                    )}
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileText className="h-4.5 w-4.5" />
                      {formLocale === "es" ? t.formsOnlineEs : t.formsOnlineEn}
                    </span>
                    <ExternalLink className="h-4 w-4" />
                  </FormChannelLink>
                ))}
              </div>
            )}
            {packets.some((packet) => packet.isPreviewPoc) ? (
              <p className="mt-3 text-[0.88rem] text-[var(--color-muted-ink)]">
                {t.formsPreviewNote}
              </p>
            ) : null}
            <h3 className="mt-10 text-base font-extrabold text-[var(--color-ink)]">
              {dict.common.docs.newPatientHeading}
            </h3>
            <p className="measure-sm mt-2 text-[0.95rem] text-[var(--color-body)]">
              {t.formsPrintableIntro}
            </p>
            <div className="mt-4">
              <DocumentList category="new-patient" locale={locale} dict={dict} />
            </div>
          </div>

          <Reveal delay={1} className="card p-7 sm:p-8 lg:sticky lg:top-32">
            <h2 className="h3">{t.missionHeading}</h2>
            <p className="mt-4">{t.missionIntro}</p>
            <ul className="list-check mt-5">
              {t.missionItems.map((item) => (
                <li key={item} className="font-semibold text-[var(--color-ink)]">
                  {item}
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
      </section>

      <section className="border-y border-[var(--color-line)] bg-[var(--color-mint)]">
        <div className="container-x section grid gap-x-14 gap-y-10 lg:grid-cols-3">
          <Reveal>
            <h2 className="h3 heading-tick">{t.insuranceHeading}</h2>
            <p className="mt-4">{t.insuranceBody}</p>
          </Reveal>
          <Reveal delay={1}>
            <h2 className="h3 heading-tick">{t.paymentHeading}</h2>
            <p className="mt-4">{t.paymentBody}</p>
          </Reveal>
          <Reveal delay={2}>
            <h2 className="h3 heading-tick">{t.expectHeading}</h2>
            <p className="mt-4">{t.expectBody}</p>
          </Reveal>
        </div>
      </section>

      {/* The map and directions the page intro promises (the old site
          delivered this with a Leaflet embed; here both offices get one). */}
      <section className="section">
        <div className="container-x">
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
