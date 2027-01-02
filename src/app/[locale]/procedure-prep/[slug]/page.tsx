import Link from "next/link";
import { notFound } from "next/navigation";

import { localePath, site } from "@/domains/practice/site";
import type { Locale } from "@/domains/practice/site";
import { DocumentBody } from "@/site/components/content/DocumentBody";
import { PrintButton } from "@/site/components/content/PrintButton";
import { ContactButton } from "@/site/components/patterns/ContactButton";
import { PageHero } from "@/site/components/patterns/PageHero";
import { TextBand } from "@/site/components/patterns/TextBand";
import { entryMetadataFor, readPage, staticParamsFor } from "@/site/content/localized-page";
import type { EntryPageProps } from "@/site/content/localized-page";
import { getPrep, prepDocs } from "@/site/content/preps";

export const generateStaticParams = staticParamsFor(prepDocs);
export const generateMetadata = entryMetadataFor(
  "/procedure-prep",
  getPrep,
  (prep) => prep.summary,
);

/** Print-only letterhead so the printed page reads as a practice handout,
 *  not a webpage. Practice name + both offices + the numbers patients need. */
function PrintLetterhead({
  locale,
  t,
}: Readonly<{
  locale: Locale;
  t: { printPhoneLabel: string; printTextLabel: string };
}>) {
  return (
    <div className="hidden text-center print:block">
      <p className="text-[16pt] font-bold">{site.name}</p>
      <p className="mt-1 text-[9pt]">
        {site.locations
          .map((l) => `${l.name[locale]}: ${l.street}, ${l.city}, ${l.region} ${l.postal}`)
          .join("   ·   ")}
      </p>
      <p className="text-[9pt]">
        {t.printPhoneLabel}: <span className="bidi-ltr">{site.phone.display}</span>
        {"   ·   "}
        {t.printTextLabel}: <span className="bidi-ltr">{site.textLine.display}</span>
        {"   ·   "}
        <span className="bidi-ltr">{site.domain}</span>
      </p>
      <hr className="mt-3 mb-6 border-t-2 border-black" />
    </div>
  );
}

export default async function PrepDetailPage({ params }: Readonly<EntryPageProps>) {
  const { locale, slug, dict } = await readPage(params);
  const t = dict.procedurePrep;
  const doc = getPrep(slug);
  if (!doc) notFound();

  return (
    <>
      <PageHero
        title={doc.title[locale]}
        lead={doc.regimen[locale]}
        before={<PrintLetterhead locale={locale} t={t} />}
        back={{
          href: localePath(locale, "/procedure-prep"),
          label: t.backToAll,
          className: "print-hide",
        }}
        sectionClassName="print:border-0 print:bg-white"
        headingClassName="print:mt-0"
      >
        <div className="print-hide mt-6 flex flex-wrap items-center gap-x-6 gap-y-4">
          <PrintButton label={t.print} />
          <p className="measure-sm text-[0.9rem] text-[var(--color-muted-ink)]">{t.blanksHint}</p>
        </div>
      </PageHero>

      <article className="section-sm">
        <div className="container-tight">
          <DocumentBody sections={doc.sections[locale]} />

          {/* The human channel, on-page — patients mid-prep should never dig
              for a number. Hidden in print; the letterhead carries it there. */}
          <div className="print-hide mt-12 border-t border-[var(--color-line)] pt-7">
            <h2 className="text-base font-extrabold text-[var(--color-ink)]">
              {t.questionsHeading}
            </h2>
            <p className="measure mt-2 text-[0.98rem] text-[var(--color-body)]">
              {t.questionsBody}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <ContactButton
                channel="text"
                label={dict.common.textUs}
                iconClassName="h-4.5 w-4.5"
              />
              <ContactButton
                channel="call"
                label={dict.common.callUs}
                variant="outline"
                iconClassName="h-4.5 w-4.5"
              />
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
              <PrintButton label={t.print} />
              <Link href={localePath(locale, "/procedure-prep")} className="link-line">
                <span aria-hidden className="inline-block rtl:-scale-x-100">
                  ←
                </span>{" "}
                {t.backToAll}
              </Link>
            </div>
          </div>
        </div>
      </article>

      <TextBand dict={dict} />
    </>
  );
}
