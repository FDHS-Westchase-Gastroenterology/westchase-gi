import Link from "next/link";

import type { RecoveryEntry } from "@/domains/activity/contract/recovery";
import { readRecovery } from "@/domains/activity/server/recovery/recovery";
import { formatReceived } from "@/domains/requests/contract/format";
import type { Actor } from "@/platform/session/auth";

import { CASE_COPY, linksTo, resolutionOf, subjectOf } from "./recovery-copy";
import { ReviewButton } from "./review-button";

/* Administrators only: what did not end the way it should, until it is known how it ended. */

const MUTED = "text-[0.85rem] leading-relaxed text-[var(--color-muted-ink)]";
const HEADING_ID = "needs-attention";

function Entry({ entry }: Readonly<{ entry: RecoveryEntry }>) {
  const { title, known, next } = CASE_COPY[entry.kind];
  const subject = subjectOf(entry);
  const resolution = resolutionOf(entry);
  return (
    <li
      className="border-t border-[var(--color-line)] p-4 first:border-t-0"
      data-testid="recovery-case"
    >
      <h3 className="text-[0.95rem] font-bold text-[var(--color-ink)]">{title}</h3>
      {subject === null ? null : (
        <p className="text-[0.9rem] text-[var(--color-body)]">{subject}</p>
      )}
      <p className="mt-1 max-w-[70ch] text-[0.9rem] leading-relaxed text-[var(--color-body)]">
        {known} {resolution === null ? next : null}
      </p>
      <p className={`mt-1 ${MUTED}`}>
        Found {formatReceived(entry.foundAt, true)}
        {entry.reference === null ? null : ` · Reference ${entry.reference.slice(0, 8)}`}
        {resolution === null ? null : ` · ${resolution}`}
      </p>
      {resolution === null ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          {linksTo(entry.links).map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className="text-[0.9rem] font-bold text-[var(--color-teal-ink)] underline underline-offset-2"
            >
              {label}
            </Link>
          ))}
          {entry.closes === "by_review" ? <ReviewButton caseId={entry.id} title={title} /> : null}
        </div>
      ) : null}
    </li>
  );
}

export async function NeedsAttention({ actor, now }: Readonly<{ actor: Actor; now: Date }>) {
  const list = await readRecovery(actor, now);
  return (
    <section aria-labelledby={HEADING_ID} className="mt-6">
      <h2
        id={HEADING_ID}
        tabIndex={-1}
        className="scroll-mt-24 text-[1.05rem] font-black text-[var(--color-ink)]"
      >
        Needs attention
      </h2>
      <p className="mt-1.5 max-w-[65ch] text-[0.9rem] leading-relaxed text-[var(--color-muted-ink)]">
        Changes that were cut off and records that don&rsquo;t agree. The portal reports them here
        and never corrects them by itself.
      </p>
      {list.ok && list.entries.length > 0 ? (
        <ul className="mt-4 rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-white">
          {list.entries.map((entry) => (
            <Entry key={entry.id} entry={entry} />
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-[0.9rem] text-[var(--color-muted-ink)]">
          {list.ok
            ? "Nothing needs attention."
            : "This could not be read right now, so there may be something. Reload the page to try again."}
        </p>
      )}
    </section>
  );
}
