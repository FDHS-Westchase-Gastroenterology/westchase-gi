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
import type {
  ActivityRow,
  AppointmentAction,
} from "@/domains/activity/contract/activity-contracts";
import { practiceDate, practiceTime } from "@/platform/time/week-calendar";

import {
  activityActor,
  activityChange,
  activityInitials,
  activityMeta,
  phraseActivityRow,
} from "./activity-model";

/* One row of the Activity log (issue #357; Figma section 14): an icon for
   what happened, the sentence with its people in bold, and the time. The
   whole row is a disclosure (HIG Disclosure controls): it opens in place
   to how things stood before and after, who made the change and when, and
   the way to the record or the day on the Schedule. Closed rows stay
   closed when the list grows; each row keeps its own state. */

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const APPOINTMENT_ICONS = {
  booked: CalendarCheck,
  moved: Clock,
  cancelled: X,
  checked_in: Check,
  no_show: CircleAlert,
  completed: ClipboardCheck,
} as const satisfies Record<AppointmentAction, Icon>;

function iconFor(row: Readonly<ActivityRow>): Icon {
  if (row.appointmentAction !== null) return APPOINTMENT_ICONS[row.appointmentAction];
  if (row.category === "schedule") return Calendar;
  if (row.category === "settings") return Settings;
  if (row.source === "patient" || row.action === "auth.sign_in") return User;
  if (row.action === "request.create") return Mail;
  if (row.action === "request.call_outcome") return Phone;
  if (row.category === "requests") return ClipboardCheck;
  if (row.entity.startsWith("staff")) return Users;
  return Activity;
}

/** The sentence with the patient and provider set in bold where it names them. */
function emphasize(sentence: string, names: readonly (string | null)[]): ReactNode[] {
  const present = [...new Set(names)]
    .filter((name): name is string => name !== null && name !== "" && sentence.includes(name))
    .toSorted((a, b) => b.length - a.length);
  if (present.length === 0) return [sentence];
  const escaped = present.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // The capture group puts every name at an odd place in the split, so no lookup is needed;
  // Each bold part is keyed by where it starts in the sentence.
  const parts = sentence.split(new RegExp(`(${escaped.join("|")})`));
  let offset = 0;
  return parts.map((part, place) => {
    const start = offset;
    offset += part.length;
    return place % 2 === 1 ? <strong key={`at-${String(start)}`}>{part}</strong> : part;
  });
}

function recordHref(row: Readonly<ActivityRow>): string | null {
  if (row.patientId !== null) return `/admin/schedule?patient=${row.patientId}`;
  if (row.requestId !== null) return `/admin/schedule?request=${row.requestId}`;
  return null;
}

function scheduleHref(row: Readonly<ActivityRow>): string | null {
  if (row.appointmentStart === null) return null;
  return `/admin/schedule?view=day&date=${practiceDate(row.appointmentStart)}`;
}

export function ActivityLogRow({ row, now }: Readonly<{ row: ActivityRow; now: Date }>) {
  const actor = activityActor(row);
  const sentence = phraseActivityRow(row, now);
  const Glyph = iconFor(row);
  const tone = row.appointmentAction === "cancelled" ? "coral" : "plain";
  const change = activityChange(row);
  const record = recordHref(row);
  const schedule = scheduleHref(row);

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
            <strong>{actor}</strong> {emphasize(sentence, [row.patientName, row.providerName])}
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
                <AvatarFallback>{activityInitials(actor)}</AvatarFallback>
              </Avatar>
              {activityMeta(row)}
            </p>
            {record === null && schedule === null ? null : (
              <div className="wgi-activity-links flex flex-wrap gap-2">
                {record === null ? null : (
                  <Link
                    href={record}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Open record
                  </Link>
                )}
                {schedule === null ? null : (
                  <Link href={schedule} className={buttonVariants({ size: "sm" })}>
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
