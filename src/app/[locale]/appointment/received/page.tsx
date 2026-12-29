import type { Metadata } from "next";
import { connection } from "next/server";

import { Check, Phone } from "@/design/icons";
import { consumeRequestReceipt } from "@/domains/requests/server/intake";
import { ContactButton } from "@/site/components/patterns/ContactButton";
import { readPage } from "@/site/content/localized-page";
import type { PageProps } from "@/site/content/localized-page";
import type { Dictionary } from "@/site/localization/i18n";

export const runtime = "nodejs";

interface ReceiptPageProps extends PageProps {
  searchParams: Promise<{
    failure?: string | string[];
    receipt?: string | string[];
  }>;
}

/** What the page says. Without a receipt or a stated failure, nobody knows how the send ended. */
function wordsFor(dict: Readonly<Dictionary>, failure: string | null): readonly [string, string] {
  const { form } = dict.appointment;
  const r = dict.requestReceipt;
  const byFailure: Record<string, readonly [string, string]> = {
    "1": [r.failureHeading, r.failureBody],
    expired: [form.expiredHeading, form.expiredBody],
    conflict: [form.conflictHeading, form.conflictBody],
  };
  return (
    (failure !== null ? byFailure[failure] : undefined) ?? [form.unknownHeading, r.unknownBody]
  );
}

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  const { dict } = await readPage(params);
  return {
    title: dict.appointment.title,
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}

export default async function RequestReceiptPage({
  params,
  searchParams,
}: Readonly<ReceiptPageProps>) {
  await connection();
  const [{ locale, dict }, { receipt, failure }] = await Promise.all([
    readPage(params),
    searchParams,
  ]);
  const successful = typeof receipt === "string" && (await consumeRequestReceipt(receipt, locale));
  const [heading, body] = successful
    ? [dict.requestReceipt.successHeading, dict.requestReceipt.successBody]
    : wordsFor(dict, receipt === undefined && typeof failure === "string" ? failure : null);
  const StatusIcon = successful ? Check : Phone;

  return (
    <section className="section min-h-[55vh] bg-[var(--color-mint)]">
      <div className="container-tight">
        <div className="card flex flex-col items-center px-6 py-10 text-center sm:px-12 sm:py-14">
          <span
            aria-hidden="true"
            className={`inline-flex h-16 w-16 items-center justify-center rounded-full ${
              successful
                ? "bg-[var(--color-mint-2)] text-[var(--color-teal-ink)]"
                : "bg-[var(--color-amber-soft)] text-[var(--color-ink)]"
            }`}
          >
            <StatusIcon className="h-8 w-8" />
          </span>
          <h1 className="h1 heading-tick heading-tick--center mt-7">{heading}</h1>
          <p className="lead measure-sm mt-4 text-[var(--color-body)]">{body}</p>
          <p className="mt-7 font-bold text-[var(--color-ink)]">
            {dict.requestReceipt.contactLine}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <ContactButton channel="call" label={dict.common.callUs} />
            <ContactButton channel="text" label={dict.common.textUs} variant="outline" />
          </div>
        </div>
      </div>
    </section>
  );
}
