import Link from "next/link";

import { ArrowRight, Download, FileText, MessageSquare } from "@/design/icons";
import { site } from "@/domains/practice/site";
import type { Dictionary } from "@/site/localization/i18n";

export interface DocumentRow {
  readonly id: string;
  readonly label: string;
  readonly file: string | null;
  readonly onlineHref?: string;
}

/**
 * Slot-aware document list: renders a download link only when a real PDF
 * exists in `/public/documents`, links disease-information sheets to their
 * on-site education page, and otherwise offers the staffed text line.
 */
export function DocumentList({
  items,
  dict,
}: Readonly<{ items: readonly DocumentRow[]; dict: Dictionary }>) {
  const d = dict.common.docs;
  return (
    <ul className="divide-y divide-[var(--color-line)] rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-white">
      {items.map((doc) => (
        <li key={doc.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
          <FileText className="h-4.5 w-4.5 flex-none text-[var(--color-teal-ink)]" />
          <span className="min-w-0 flex-1 font-semibold text-[var(--color-ink)]">{doc.label}</span>
          {doc.onlineHref !== undefined ? (
            <Link href={doc.onlineHref} className="link-line text-[0.92rem]">
              {d.readOnline} <ArrowRight className="h-4 w-4" />
            </Link>
          ) : null}
          {doc.file !== null && doc.file !== "" ? (
            <a
              href={doc.file}
              className="link-line text-[0.92rem]"
              download
              data-telemetry-event="doc_download"
              data-telemetry-route={`documents:${doc.id}`}
            >
              <Download className="h-4 w-4" /> {d.download}
            </a>
          ) : doc.onlineHref !== undefined ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-mint)] px-3 py-1.5 text-[0.88rem] font-bold text-[var(--color-teal-ink)]"
              title={d.pendingExplainer}
            >
              {d.printablePending}
            </span>
          ) : (
            <a
              href={site.textLine.href}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-mint)] px-3 py-1.5 text-[0.88rem] font-bold text-[var(--color-teal-ink)] transition-colors hover:bg-[var(--color-mint-2)]"
              title={d.pendingExplainer}
              data-telemetry-event="doc_request_by_text"
              data-telemetry-route={`documents:${doc.id}`}
            >
              <MessageSquare className="h-3.5 w-3.5" /> {d.requestByText}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
