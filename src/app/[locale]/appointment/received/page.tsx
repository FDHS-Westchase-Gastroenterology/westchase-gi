import type { Metadata } from "next";
import { connection } from "next/server";

import { Check, MessageSquare, Phone } from "@/design/icons";
import { buttonVariants } from "@/design/ui/button-variants";
import { site } from "@/domains/practice/site";
import { consumeRequestReceipt } from "@/domains/requests/server/intake";
import { getDictionary, isLocale } from "@/site/localization/i18n";

export const runtime = "nodejs";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    failure?: string | string[];
    receipt?: string | string[];
  }>;
}

type Dict = ReturnType<typeof getDictionary>;

/** What the page says. Without a receipt or a stated failure, nobody knows how the send ended. */
function wordsFor(dict: Readonly<Dict>, failure: string | null): readonly [string, string] {
  const { form } = dict.appointment;
  const receipt = dict.requestReceipt;
  switch (failure) {
    case "1":
      return [receipt.failureHeading, receipt.failureBody];
    case "expired":
      return [form.expiredHeading, form.expiredBody];
    case "conflict":
      return [form.conflictHeading, form.conflictBody];
    case null:
    default:
      return [form.unknownHeading, receipt.unknownBody];
  }
}

async function receiptState({ params, searchParams }: Readonly<PageProps>) {
  await connection();
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = isLocale(rawLocale) ? rawLocale : "en";
  const dict = getDictionary(locale);
  const { receipt, failure } = query;
  const successful = typeof receipt === "string" && (await consumeRequestReceipt(receipt, locale));
  const { successHeading, successBody } = dict.requestReceipt;
  const [heading, body] = successful
    ? [successHeading, successBody]
    : wordsFor(dict, receipt === undefined && typeof failure === "string" ? failure : null);
  return { dict, successful, heading, body };
}

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = isLocale(rawLocale) ? rawLocale : "en";
  const dict = getDictionary(locale);

  return {
    title: dict.appointment.title,
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}

export default async function RequestReceiptPage(props: Readonly<PageProps>) {
  const { dict, successful, heading, body } = await receiptState(props);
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
            <a href={site.phone.href} data-slot="button" className={buttonVariants()}>
              <Phone className="h-4 w-4" />
              {dict.common.callUs}
            </a>
            <a
              href={site.textLine.href}
              data-slot="button"
              className={buttonVariants({ variant: "outline" })}
            >
              <MessageSquare className="h-4 w-4" />
              {dict.common.textUs}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
