import { localePath } from "@/domains/practice/site";
import { ContentLinkList } from "@/site/components/content/ContentLinkList";
import { PageHero } from "@/site/components/patterns/PageHero";
import { Reveal } from "@/site/components/patterns/Reveal";
import { TextBand } from "@/site/components/patterns/TextBand";
import { educationByGroup } from "@/site/content/education";
import { metadataFor, readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";

export const generateMetadata = metadataFor("/patient-education", "patientEducation");

export default async function PatientEducationPage({ params }: Readonly<PageProps>) {
  const { locale, dict } = await readPage(params);
  const t = dict.education;
  const mapTopics = (topics: typeof educationByGroup.procedures) =>
    topics.map((topic) => ({
      key: topic.slug,
      href: localePath(locale, `/patient-education/${topic.slug}`),
      title: topic.title[locale],
      subtitle: topic.summary[locale],
    }));

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      <section className="section-sm">
        <div className="container-x grid items-start gap-x-14 gap-y-12 lg:grid-cols-2">
          <Reveal>
            <h2 className="h2 heading-tick">{t.proceduresHeading}</h2>
            <p className="measure-sm mt-3 text-[var(--color-body)]">{t.proceduresIntro}</p>
            <ContentLinkList items={mapTopics(educationByGroup.procedures)} spacing="relaxed" />
          </Reveal>
          <Reveal delay={1}>
            <h2 className="h2 heading-tick">{t.conditionsHeading}</h2>
            <p className="measure-sm mt-3 text-[var(--color-body)]">{t.conditionsIntro}</p>
            <ContentLinkList items={mapTopics(educationByGroup.conditions)} spacing="relaxed" />
          </Reveal>
        </div>
      </section>

      <TextBand dict={dict} />
    </>
  );
}
