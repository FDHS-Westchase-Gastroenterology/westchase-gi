"use client";

import { cn } from "cn";
import type { RefObject } from "react";

import { Activity, Calendar, ChevronDown, Search } from "@/design/icons";
import { Avatar, AvatarFallback } from "@/design/ui/avatar";
import { Button, PlainButton } from "@/design/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/design/ui/empty";
import { Input } from "@/design/ui/input";
import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/design/ui/menu";
import { ToggleGroup, Toggle } from "@/design/ui/toggle-group";
import {
  ACTIVITY_CATEGORY_LABELS,
  ACTIVITY_QUERY_MAX,
  activityHref,
  APPOINTMENT_ACTION_LABELS,
  APPOINTMENT_ACTIONS,
} from "@/domains/activity/contract/activity-contracts";
import type {
  ActivityCategory,
  ActivityRow,
  ActivityUrlFilters,
  AppointmentAction,
} from "@/domains/activity/contract/activity-contracts";
import { fullDay, practiceDate } from "@/platform/time/week-calendar";

import { ActivityDateRange } from "./activity-date-range";
import { ActivityLogRow } from "./activity-log-row";
import { hasFilters } from "./activity-reader";
import type { ActivityReader } from "./activity-reader";

/* The Activity log's parts (issue #357): the header's search, the filter
   bar, the failure and empty states, and the day-grouped list. They hold no
   state; activity-reader.ts owns the filters, the search and the reads. */

export interface ActivityProvider {
  readonly id: string;
  readonly name: string;
  readonly initials: string;
}

const EVERYTHING = "everything";
const ANY_PROVIDER = "";

function activityDayBand(iso: string, now: Date): string {
  const day = practiceDate(iso);
  const long = fullDay(iso);
  if (day === practiceDate(now)) return `Today · ${long}`;
  if (day === practiceDate(now.getTime() - 86_400_000)) return `Yesterday · ${long}`;
  return long;
}

/** Rows grouped under their practice-local day, in the order they came. */
function byDay(rows: readonly ActivityRow[]): { day: string; rows: ActivityRow[] }[] {
  const days: { day: string; rows: ActivityRow[] }[] = [];
  for (const row of rows) {
    const day = practiceDate(row.occurredAt);
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }
  return days;
}

export function ActivityHeader({
  query,
  onSearch,
}: Readonly<{ query: string; onSearch: (text: string) => void }>) {
  return (
    <header className="wgi-activity-head">
      <h1 id="audit-heading" className="wgi-activity-title">
        Activity log
      </h1>
      <label className="wgi-activity-search">
        <Search width={18} height={18} aria-hidden="true" />
        <Input
          type="search"
          motion="none"
          value={query}
          placeholder="Search people, patients, changes"
          aria-label="Search the activity log"
          maxLength={ACTIVITY_QUERY_MAX}
          autoComplete="off"
          spellCheck={false}
          data-testid="activity-search"
          onChange={(event) => {
            onSearch(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query !== "") {
              event.preventDefault();
              onSearch("");
            }
          }}
        />
      </label>
    </header>
  );
}

function ProviderMenu({
  providers,
  providerId,
  onPick,
}: Readonly<{
  providers: readonly ActivityProvider[];
  providerId: string | undefined;
  onPick: (providerId: string | undefined) => void;
}>) {
  const provider = providers.find((candidate) => candidate.id === providerId);
  return (
    <Menu>
      <MenuTrigger className="wgi-activity-pick" data-testid="activity-provider-trigger">
        {provider === undefined ? null : (
          <Avatar aria-hidden="true">
            <AvatarFallback>{provider.initials}</AvatarFallback>
          </Avatar>
        )}
        <span>
          {providerId === undefined ? "Any provider" : (provider?.name ?? "Selected provider")}
        </span>
        <ChevronDown width={14} height={14} aria-hidden="true" />
      </MenuTrigger>
      <MenuContent
        align="end"
        className="wgi-activity-popover max-h-[min(24rem,var(--available-height,24rem))] min-w-60 overflow-y-auto"
      >
        <MenuRadioGroup
          value={providerId ?? ANY_PROVIDER}
          onValueChange={(value: string) => {
            onPick(value === ANY_PROVIDER ? undefined : value);
          }}
        >
          <MenuRadioItem value={ANY_PROVIDER} closeOnSelect>
            Any provider
          </MenuRadioItem>
          {providers.length > 0 ? <MenuSeparator /> : null}
          {providers.map((candidate) => (
            <MenuRadioItem key={candidate.id} value={candidate.id} closeOnSelect>
              <Avatar aria-hidden="true">
                <AvatarFallback>{candidate.initials}</AvatarFallback>
              </Avatar>
              <span className="truncate">{candidate.name}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

export function ActivityFilterBar({
  filters,
  categories,
  providers,
  today,
  onApply,
}: Readonly<{
  filters: ActivityUrlFilters;
  categories: readonly ActivityCategory[];
  providers: readonly ActivityProvider[];
  today: string;
  onApply: (next: ActivityUrlFilters) => void;
}>) {
  const category = filters.categories?.length === 1 ? filters.categories[0] : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <ToggleGroup
          className="flex flex-wrap gap-2"
          aria-label="What changed"
          data-testid="activity-categories"
          value={filters.categories === undefined ? [EVERYTHING] : [...filters.categories]}
          onValueChange={(value: readonly string[]) => {
            const picked = categories.find((candidate) => candidate === value.at(-1));
            onApply({
              ...filters,
              categories: picked === undefined ? undefined : [picked],
              appointmentActions:
                picked === "appointments" ? filters.appointmentActions : undefined,
            });
          }}
        >
          <Toggle value={EVERYTHING} className="wgi-activity-chip">
            Everything
          </Toggle>
          {categories.map((candidate) => (
            <Toggle key={candidate} value={candidate} className="wgi-activity-chip">
              {ACTIVITY_CATEGORY_LABELS[candidate]}
            </Toggle>
          ))}
        </ToggleGroup>
        <div className="flex gap-2">
          <ProviderMenu
            providers={providers}
            providerId={filters.providerId}
            onPick={(providerId) => {
              onApply({ ...filters, providerId });
            }}
          />
          <ActivityDateRange
            from={filters.from}
            to={filters.to}
            today={today}
            onChange={(range) => {
              onApply({ ...filters, from: range.from, to: range.to });
            }}
          />
        </div>
      </div>

      {category === "appointments" ? (
        <ToggleGroup
          multiple
          className="wgi-activity-actions flex flex-wrap gap-2"
          aria-label="Appointment changes"
          data-testid="activity-actions"
          value={[...(filters.appointmentActions ?? [])]}
          onValueChange={(value: readonly string[]) => {
            const actions = APPOINTMENT_ACTIONS.filter((action) => value.includes(action));
            onApply({
              ...filters,
              appointmentActions: actions.length > 0 ? actions : undefined,
            });
          }}
        >
          {APPOINTMENT_ACTIONS.map((action: AppointmentAction) => (
            <Toggle key={action} value={action} className="wgi-activity-chip">
              {APPOINTMENT_ACTION_LABELS[action]}
            </Toggle>
          ))}
        </ToggleGroup>
      ) : null}
    </>
  );
}

/** What the feed says instead of rows. */
function ActivityNotice({
  testId,
  icon: Icon,
  title,
  text,
  className,
  action,
}: Readonly<{
  testId: string;
  icon: typeof Activity;
  title: string;
  text: string;
  className?: string;
  action?: Readonly<{ label: string; testId?: string; onClick: () => void }>;
}>) {
  return (
    <Empty className={cn("px-6 py-14", className)} data-testid={testId}>
      <EmptyHeader>
        <EmptyMedia
          className="grid size-12 place-items-center rounded-full bg-slate-100 text-navy-800"
          aria-hidden="true"
        >
          <Icon width={22} height={22} />
        </EmptyMedia>
        <EmptyTitle className="font-[family-name:var(--font-body),Arial,sans-serif] text-[1.125rem] font-bold tracking-normal text-wgi-name">
          {title}
        </EmptyTitle>
        <EmptyDescription className="max-w-[44ch] text-[0.9375rem] leading-[1.45] text-wgi-muted">
          {text}
        </EmptyDescription>
      </EmptyHeader>
      {action === undefined ? null : (
        <EmptyContent>
          <Button
            variant="outline"
            size="sm"
            className="wgi-activity-pill"
            data-testid={action.testId}
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

const FIRST_DAY_NOTICE = {
  testId: "activity-empty-first",
  className: "min-h-[36rem] rounded-none border-t border-wgi-rule",
  icon: Activity,
  title: "The log fills in as your team works",
  text: "Bookings, calls, check-ins, hours and settings changes appear here as they happen, newest first, with the person who made each one.",
} as const;

function ActivityDays({
  log,
  at,
  sentinel,
  firstDay,
}: Readonly<{
  log: ActivityReader;
  at: Date;
  sentinel: RefObject<HTMLDivElement | null>;
  /** The log holds only sign-ins: the first-day sentence closes it. */
  firstDay: boolean;
}>) {
  const { cursor, loadingMore } = log;
  const onMore = () => {
    void log.readMore();
  };
  return (
    <>
      {byDay(log.rows).map((group) => (
        <section
          key={group.day}
          className="border-t border-wgi-rule first:border-t-0"
          aria-labelledby={`activity-day-${group.day}`}
        >
          <h2 id={`activity-day-${group.day}`} className="wgi-activity-band">
            {activityDayBand(group.rows[0]?.occurredAt ?? `${group.day}T12:00:00Z`, at)}
          </h2>
          <ol>
            {group.rows.map((row) => (
              <ActivityLogRow key={row.id} row={row} />
            ))}
          </ol>
        </section>
      ))}
      {firstDay ? <ActivityNotice {...FIRST_DAY_NOTICE} /> : null}
      {cursor === null && !firstDay ? (
        <p className="flex justify-center border-t border-wgi-rule px-5 pt-4 pb-5 text-[0.875rem] text-wgi-muted">
          That is everything the log holds for this view.
        </p>
      ) : null}
      {cursor === null ? null : (
        <div
          ref={sentinel}
          className="flex justify-center border-t border-wgi-rule px-5 pt-4 pb-5 text-[0.875rem] text-wgi-muted"
        >
          {log.moreFailed ? (
            <p data-testid="activity-more-error">
              The next changes could not be loaded.{" "}
              <PlainButton
                className="cursor-pointer font-bold text-navy-800 underline underline-offset-[2px]"
                onClick={onMore}
              >
                Try again
              </PlainButton>
            </p>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="wgi-activity-pill"
              disabled={loadingMore}
              data-testid="activity-load-more"
              onClick={onMore}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

export function ActivityHiddenLine({
  hidden,
  onClear,
}: Readonly<{ hidden: number; onClear: () => void }>) {
  return (
    <p className="text-[0.875rem] text-wgi-muted" data-testid="activity-hidden">
      {hidden.toLocaleString("en-US")} hidden by these filters ·{" "}
      <PlainButton
        className="cursor-pointer font-bold text-navy-800 underline underline-offset-[2px]"
        data-testid="activity-clear-all"
        onClick={onClear}
      >
        Clear all
      </PlainButton>
    </p>
  );
}

function feedNotice(
  log: ActivityReader,
  quiet: boolean,
): Parameters<typeof ActivityNotice>[0] | null {
  const { failed, hidden, rows, shown } = log;
  if (failed === "unavailable" || failed === "unauthorized") {
    return {
      testId: "activity-error",
      icon: Activity,
      title: "The log could not be loaded",
      text: "Nothing was changed. Check the connection, then try again.",
      action: { label: "Try again", onClick: log.retry },
    };
  }
  if (failed === "invalid_command") {
    return {
      testId: "activity-invalid",
      icon: Search,
      title: "That search or filter could not be applied",
      text: "A search can hold up to eight words. Shorten it, or clear the filters to see everything.",
      action: { label: "Clear all", onClick: log.clearAll },
    };
  }
  if (rows.length > 0) return null;
  if (quiet) return FIRST_DAY_NOTICE;
  if (activityHref(shown.filters) === "/admin/audit?category=appointments" && shown.query === "") {
    return {
      testId: "activity-empty-appointments",
      icon: Calendar,
      title: "No appointment changes yet",
      text: "Bookings, check-ins, moves and cancellations appear here as soon as someone makes one.",
      action: { label: "Show everything", onClick: log.clearAll },
    };
  }
  return {
    testId: "activity-empty-filtered",
    icon: Search,
    title: log.filtered ? "Nothing matches" : "Nothing to show",
    text:
      hidden > 0
        ? `${hidden.toLocaleString("en-US")} ${hidden === 1 ? "change is" : "changes are"} hidden by these filters.`
        : "No change fits this search and these filters.",
    action: { label: "Clear all", testId: "activity-clear-all", onClick: log.clearAll },
  };
}

/** What the feed holds: a failure, an empty state, or the days. */
export function ActivityFeed({
  log,
  at,
  sentinel,
}: Readonly<{ log: ActivityReader; at: Date; sentinel: RefObject<HTMLDivElement | null> }>) {
  const { hidden, loading, rows, shown } = log;
  const quiet = !hasFilters(shown.filters) && shown.query === "" && hidden === 0;
  const notice = feedNotice(log, quiet);
  return (
    <section
      className="wgi-activity-feed"
      aria-labelledby="audit-heading"
      aria-busy={loading}
      data-loading={loading ? "" : undefined}
      data-testid="activity-feed"
    >
      {notice !== null ? (
        <ActivityNotice {...notice} />
      ) : (
        <ActivityDays
          log={log}
          at={at}
          sentinel={sentinel}
          firstDay={
            quiet && log.cursor === null && rows.every((row) => row.category === "sign_ins")
          }
        />
      )}
    </section>
  );
}
