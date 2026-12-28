import { connection } from "next/server";

import { MessageSquare, Phone } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { site } from "@/domains/practice/site";
import { issueSubmission } from "@/domains/requests/server/submission";
import { AppointmentForm } from "@/site/components/appointment/AppointmentForm";
import { HoursTable } from "@/site/components/locations/HoursTable";
import { PageHero } from "@/site/components/patterns/PageHero";
import { metadataFor, readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";

export const generateMetadata = metadataFor("/appointment", "appointment");

export default async function AppointmentPage({ params }: Readonly<PageProps>) {
  // Each visit gets a form of its own, so this page is never built ahead or cached.
  await connection();
  const { locale, dict } = await readPage(params);
  const t = dict.appointment;

  const submission = issueSubmission();

  return (
    <>
      <PageHero title={t.title} lead={t.intro} />

      <section className="section">
        <div className="container-x grid items-start gap-x-14 gap-y-10 lg:grid-cols-[1.25fr_1fr]">
          <AppointmentForm locale={locale} dict={dict} submission={submission} />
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
