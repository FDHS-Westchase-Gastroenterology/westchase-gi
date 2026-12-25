import type { ReactNode } from "react";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/design/ui/table";
import type {
  PortalReleaseEngagementResult,
  PortalReleaseEngagementRow,
} from "@/domains/releases/server/release-engagement";
import { formatReceived } from "@/domains/requests/contract/format";

function countLabel(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

const NOTE = "mt-0.5 block text-[0.8rem] text-[var(--color-muted-ink)]";

/** A fact about one staff member, and when it last happened. */
function Fact({ value, note }: Readonly<{ value: ReactNode; note: string }>) {
  return (
    <>
      <strong className="block text-[var(--color-ink)]">{value}</strong>
      <span className={NOTE}>{note}</span>
    </>
  );
}

const nothing = (text: string) => <span className="text-[var(--color-muted-ink)]">{text}</span>;
const last = (at: string) => `Last ${formatReceived(at, true)}`;
const happened = (at: string | null): at is string => at !== null && at !== "";

function response(row: PortalReleaseEngagementRow) {
  if (happened(row.hiddenAt)) {
    return <Fact value="Hidden early" note={formatReceived(row.hiddenAt, true)} />;
  }
  if (happened(row.acknowledgedAt)) {
    return <Fact value="Got it" note={formatReceived(row.acknowledgedAt, true)} />;
  }
  if (row.dismissCount > 0 && happened(row.lastDismissedAt)) {
    return <Fact value="Dismissed" note={formatReceived(row.lastDismissedAt, true)} />;
  }
  return nothing("No response yet");
}

/* What is reported about each staff member: a table column, or a card's entry on a phone. */
const REPORTED: readonly Readonly<{
  label: string;
  value: (row: PortalReleaseEngagementRow) => ReactNode;
}>[] = [
  {
    label: "Summary",
    value: (row) => (
      <Fact value={countLabel(row.viewCount, "view")} note={last(row.lastViewedAt)} />
    ),
  },
  {
    label: "Guide",
    value: (row) =>
      row.guideOpenCount === 0 || row.lastGuideOpenedAt === null ? (
        nothing("Not opened")
      ) : (
        <Fact value={countLabel(row.guideOpenCount, "open")} note={last(row.lastGuideOpenedAt)} />
      ),
  },
  {
    label: "Dismissals",
    value: (row) =>
      row.dismissCount === 0 || row.lastDismissedAt === null ? (
        nothing("None")
      ) : (
        <Fact value={row.dismissCount} note={last(row.lastDismissedAt)} />
      ),
  },
  { label: "Response", value: response },
];

export function ReleaseEngagementSection({
  engagement,
}: Readonly<{
  engagement: PortalReleaseEngagementResult;
}>) {
  return (
    <section
      aria-labelledby="release-engagement-heading"
      className="mt-10"
      data-testid="release-engagement"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <div>
          <h2
            id="release-engagement-heading"
            className="text-[1.05rem] font-black text-[var(--color-ink)]"
          >
            Release update engagement
          </h2>
          <p className="mt-1.5 max-w-[65ch] text-[0.9rem] leading-relaxed text-[var(--color-muted-ink)]">
            Who opened the August 6 update, selected the guide, or dismissed it. This records
            release interactions only—never patient information.
          </p>
        </div>
      </div>

      {engagement.status === "unavailable" ? (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--color-line)] bg-white px-5 py-4">
          <p className="font-black text-[var(--color-ink)]">Engagement is unavailable</p>
          <p className="mt-1 text-[0.88rem] leading-relaxed text-[var(--color-muted-ink)]">
            The portal could not verify the release activity right now. The technical activity
            record below is still available.
          </p>
        </div>
      ) : engagement.rows.length === 0 ? (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--color-line)] bg-white px-5 py-4">
          <p className="font-black text-[var(--color-ink)]">No one has opened this update yet</p>
          <p className="mt-1 text-[0.88rem] text-[var(--color-muted-ink)]">
            Staff will appear here after they deliberately open the summary.
          </p>
        </div>
      ) : (
        <div className="mt-4 rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-white">
          <Table data-testid="release-engagement-table" className="hidden md:table">
            <TableHeader>
              <TableRow>
                <TableHead>Staff member</TableHead>
                {REPORTED.map(({ label }) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {engagement.rows.map((row) => (
                <TableRow key={row.staffUserId} className="text-[0.88rem]">
                  <TableCell className="py-4 align-top">
                    <strong className="block text-[var(--color-ink)]">{row.displayName}</strong>
                    <span className={NOTE}>
                      {row.email}
                      {!row.active ? " · Inactive" : ""}
                    </span>
                  </TableCell>
                  {REPORTED.map(({ label, value }) => (
                    <TableCell key={label} className="py-4 align-top text-[var(--color-body)]">
                      {value(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <ul
            data-testid="release-engagement-cards"
            className="divide-y divide-[var(--color-line)] md:hidden"
          >
            {engagement.rows.map((row) => (
              <li key={row.staffUserId} className="px-5 py-5">
                <strong className="block text-[0.95rem] text-[var(--color-ink)]">
                  {row.displayName}
                </strong>
                <span className={NOTE}>
                  {row.email}
                  {!row.active ? " · Inactive" : ""}
                </span>
                <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-5 text-[0.88rem] text-[var(--color-body)]">
                  {REPORTED.map(({ label, value }) => (
                    <div key={label}>
                      <dt className="mb-1.5 text-[0.72rem] font-bold tracking-[0.055em] text-[var(--color-muted-ink)] uppercase">
                        {label}
                      </dt>
                      <dd>{value(row)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
