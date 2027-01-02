"use client";

import Link from "next/link";
import type { ComponentType, ReactNode, SVGProps } from "react";

import {
  Activity,
  Calendar,
  CalendarCheck,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  Clock,
  Mail,
  Phone,
  Settings,
  User,
  Users,
  X,
} from "@/design/icons";
import { Avatar, AvatarFallback } from "@/design/ui/avatar";
import { buttonVariants } from "@/design/ui/button-variants";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/design/ui/collapsible";
import type { ActivityIcon, ActivityRow } from "@/domains/activity/contract/activity-contracts";
import { appointmentAt, practiceTime } from "@/platform/time/week-calendar";

/* One row of the Activity log (issue #357; Figma section 14): an icon for what happened,
   the pre-formatted sentence with its people in bold, and the time. */

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const ICONS: Readonly<Record<ActivityIcon, Icon>> = {
  booked: CalendarCheck,
  moved: Clock,
  cancelled: X,
  checked_in: Check,
  no_show: CircleAlert,
  completed: ClipboardCheck,
  schedule: Calendar,
  settings: Settings,
  user: User,
  mail: Mail,
  phone: Phone,
  request: ClipboardCheck,
  staff: Users,
  activity: Activity,
};

function actorInitials(name: string): string {
  const words = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter((word) => word !== "" && !/^dr\.?$/i.test(word));
  const first = words.at(0)?.at(0) ?? "";
  const last = words.length > 1 ? (words.at(-1)?.at(0) ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

function rowMeta(row: Readonly<ActivityRow>): string {
  const how =
    row.via === "undo" ? " · Undid an earlier change" : row.via === "system" ? " · Automatic" : "";
  return `${row.actor} · ${appointmentAt(row.occurredAt)}${how}`;
}

/** The sentence with the patient and provider set in bold where it names them. */
function emphasize(sentence: string, names: readonly string[]): ReactNode[] {
  const present = [...new Set(names)]
    .filter((name) => name !== "" && sentence.includes(name))
    .toSorted((a, b) => b.length - a.length);
  if (present.length === 0) return [sentence];
  const escaped = present.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = sentence.split(new RegExp(`(${escaped.join("|")})`));
  let offset = 0;
  return parts.map((part, place) => {
    const start = offset;
    offset += part.length;
    return place % 2 === 1 ? <strong key={`at-${String(start)}`}>{part}</strong> : part;
  });
}

export function ActivityLogRow({ row }: Readonly<{ row: ActivityRow }>) {
  const Glyph = ICONS[row.icon];
  const tone = row.icon === "cancelled" ? "coral" : "plain";
  const { change, recordHref, scheduleHref } = row;

  return (
    <li className="wgi-activity-row" data-activity-row={row.id} data-category={row.category}>
      <Collapsible>
        <CollapsibleTrigger className="wgi-activity-summary" data-testid="activity-row-summary">
          <span
            className={
              tone === "coral"
                ? "grid size-8 place-items-center rounded-full bg-coral-50 text-coral-700"
                : "grid size-8 place-items-center rounded-full bg-slate-100 text-navy-800"
            }
            data-tone={tone}
            aria-hidden="true"
          >
            <Glyph width={16} height={16} />
          </span>
          <span className="min-w-0 text-[0.9375rem] leading-[1.4] [&_strong]:font-bold">
            <strong>{row.actor}</strong> {emphasize(row.sentence, row.bold)}
          </span>
          <time
            className="text-[0.8125rem] whitespace-nowrap text-wgi-muted tabular-nums max-[47.99rem]:col-start-2 max-[47.99rem]:row-start-2"
            dateTime={row.occurredAt}
          >
            {practiceTime(row.occurredAt)}
          </time>
          <ChevronRight className="wgi-activity-chevron" aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div
            className="flex flex-col items-start gap-3 pr-5 pb-[1.125rem] pl-[4.25rem] max-[47.99rem]:pl-5"
            data-testid="activity-row-detail"
          >
            {change === null ? null : (
              <dl className="w-[min(35rem,100%)] divide-y divide-wgi-rule rounded-xl border border-wgi-rule bg-white">
                <div className="flex items-baseline gap-3 px-3.5 py-[0.6875rem]">
                  <dt className="w-[3.25rem] flex-none text-[0.6875rem] leading-[1.2] font-bold tracking-[0.66px] text-wgi-label uppercase">
                    Before
                  </dt>
                  <dd data-side="before" className="text-[0.875rem] text-wgi-muted line-through">
                    {change.before}
                  </dd>
                </div>
                <div className="flex items-baseline gap-3 px-3.5 py-[0.6875rem]">
                  <dt className="w-[3.25rem] flex-none text-[0.6875rem] leading-[1.2] font-bold tracking-[0.66px] text-wgi-label uppercase">
                    After
                  </dt>
                  <dd data-side="after" className="text-[0.875rem] font-semibold text-wgi-name">
                    {change.after}
                  </dd>
                </div>
              </dl>
            )}
            <p className="flex items-center gap-2 text-[0.8125rem] text-wgi-muted">
              <Avatar aria-hidden="true">
                <AvatarFallback>{actorInitials(row.actor)}</AvatarFallback>
              </Avatar>
              {rowMeta(row)}
            </p>
            {recordHref === null && scheduleHref === null ? null : (
              <div className="wgi-activity-links flex flex-wrap gap-2">
                {recordHref === null ? null : (
                  <Link
                    href={recordHref}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Open record
                  </Link>
                )}
                {scheduleHref === null ? null : (
                  <Link href={scheduleHref} className={buttonVariants({ size: "sm" })}>
                    Show on schedule
                  </Link>
                )}
              </div>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}
