import Link from "next/link";
import { notFound } from "next/navigation";

import { ArrowRight, Download, FileText } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { localePath } from "@/domains/practice/site";
import { ArticleBody } from "@/site/components/content/ArticleBody";
import { ContactButton } from "@/site/components/patterns/ContactButton";
import { PageHero } from "@/site/components/patterns/PageHero";
import { TextBand } from "@/site/components/patterns/TextBand";
import { documents } from "@/site/content/documents";
import { educationTopics, getTopic } from "@/site/content/education";
import { entryMetadataFor, readPage, staticParamsFor } from "@/site/content/localized-page";
import type { EntryPageProps } from "@/site/content/localized-page";

export const generateStaticParams = staticParamsFor(educationTopics);
export const generateMetadata = entryMetadataFor(
  "/patient-education",
  getTopic,
  (topic) => topic.summary,
);

export default async function EducationTopicPage({ params }: Readonly<EntryPageProps>) {
  const { locale, slug, dict } = await readPage(params);
  const t = dict.education;
  const topic = getTopic(slug);
  if (!topic) notFound();

  const sheet =
    topic.relatedDocId !== undefined && topic.relatedDocId !== ""
      ? documents.find((d) => d.id === topic.relatedDocId)
      : undefined;
  const isProcedure = topic.group === "procedures";

  return (
    <>
      <PageHero
        title={topic.title[locale]}
        lead={topic.summary[locale]}
        back={{ href: localePath(locale, "/patient-education"), label: t.backToLibrary }}
      />

      <article className="section-sm">
        <div className="container-tight">
          <ArticleBody sections={topic.sections} locale={locale} />

          {/* Take-home sheet: a real download once the office's PDF exists,
              an honest "on the way" note until then (never a dead link). */}
          {sheet ? (
            <div className="card-lined mt-10 flex flex-wrap items-center justify-between gap-4 bg-[var(--color-mint)] p-6">
              <div className="flex min-w-0 items-start gap-3">
                <FileText className="mt-1 h-5 w-5 flex-none text-[var(--color-teal-ink)]" />
                <div>
                  <h2 className="text-base font-extrabold text-[var(--color-ink)]">
                    {t.sheetHeading}
                  </h2>
                  <p className="measure-sm mt-1 text-[0.95rem] text-[var(--color-body)]">
                    {sheet.file !== null && sheet.file !== ""
                      ? t.sheetBodyAvailable
                      : t.sheetBodyPending}
                  </p>
                </div>
              </div>
              {sheet.file !== null && sheet.file !== "" ? (
                <a href={sheet.file} download data-slot="button" className={buttonVariants()}>
                  <Download className="h-4 w-4" /> {dict.common.docs.download}
                </a>
              ) : (
                <ContactButton channel="text" label={dict.common.textUs} variant="outline" />
              )}
            </div>
          ) : null}

          {/* General-education disclaimer + the human channel. */}
          <div className="mt-10 border-t border-[var(--color-line)] pt-7">
            <h2 className="text-base font-extrabold text-[var(--color-ink)]">
              {t.questionsHeading}
            </h2>
            <p className="measure mt-2 text-[0.98rem] text-[var(--color-body)]">
              {t.questionsBody}
            </p>
            {isProcedure ? (
              <Link
                href={localePath(locale, "/procedure-prep")}
                className="link-line mt-4 inline-flex"
              >
                {t.prepCta} <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
          </div>
        </div>
      </article>

      <TextBand dict={dict} />
    </>
  );
}
