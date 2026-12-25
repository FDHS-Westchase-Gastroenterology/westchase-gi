"use client";

import { cn } from "cn";
import type { RefObject } from "react";

import { Activity, Calendar, ChevronDown, Search } from "@/design/icons";
import { Avatar, AvatarFallback } from "@/design/ui/avatar";
import { Button } from "@/design/ui/button";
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
import { ToggleGroup, ToggleGroupItem } from "@/design/ui/toggle-group";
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
import { practiceDate } from "@/platform/time/week-calendar";

import { ActivityDateRange } from "./activity-date-range";
import { ActivityLogRow } from "./activity-log-row";
import { activityDayBand } from "./activity-model";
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
          <Avatar size="sm" aria-hidden="true">
            <AvatarFallback>{provider.initials}</AvatarFallback>
          </Avatar>
        )}
        <span>
          {providerId === undefined ? "Any provider" : (provider?.name ?? "Selected provider")}
        </span>
        <ChevronDown width={14} height={14} aria-hidden="true" />
      </MenuTrigger>
      <MenuContent align="end" className="wgi-activity-popover wgi-activity-menu">
        <MenuRadioGroup
          value={providerId ?? ANY_PROVIDER}
          onValueChange={(value: string) => {
            onPick(value === ANY_PROVIDER ? undefined : value);
          }}
        >
          <MenuRadioItem value={ANY_PROVIDER} closeOnClick>
            Any provider
          </MenuRadioItem>
          {providers.length > 0 ? <MenuSeparator /> : null}
          {providers.map((candidate) => (
            <MenuRadioItem key={candidate.id} value={candidate.id} closeOnClick>
              <Avatar size="sm" aria-hidden="true">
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
      <div className="wgi-activity-bar">
        <ToggleGroup
          className="wgi-activity-chips"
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
          <ToggleGroupItem value={EVERYTHING} className="wgi-activity-chip">
            Everything
          </ToggleGroupItem>
          {categories.map((candidate) => (
            <ToggleGroupItem key={candidate} value={candidate} className="wgi-activity-chip">
              {ACTIVITY_CATEGORY_LABELS[candidate]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="wgi-activity-picks">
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
          className="wgi-activity-chips wgi-activity-actions"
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
            <ToggleGroupItem key={action} value={action} className="wgi-activity-chip">
              {APPOINTMENT_ACTION_LABELS[action]}
            </ToggleGroupItem>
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
    <Empty className={cn("wgi-activity-empty", className)} data-testid={testId}>
      <EmptyHeader>
        <EmptyMedia variant="icon" className="wgi-activity-empty-disc" aria-hidden="true">
          <Icon width={22} height={22} />
        </EmptyMedia>
        <EmptyTitle className="wgi-activity-empty-title">{title}</EmptyTitle>
        <EmptyDescription className="wgi-activity-empty-text">{text}</EmptyDescription>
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
          className="wgi-activity-day"
          aria-labelledby={`activity-day-${group.day}`}
        >
          <h2 id={`activity-day-${group.day}`} className="wgi-activity-band">
            {activityDayBand(group.rows[0]?.occurredAt ?? `${group.day}T12:00:00Z`, at)}
          </h2>
          <ol className="wgi-activity-rows">
            {group.rows.map((row) => (
              <ActivityLogRow key={`${row.source}:${row.id}`} row={row} now={at} />
            ))}
          </ol>
        </section>
      ))}
      {firstDay ? <ActivityFirstDay /> : null}
      {cursor === null && !firstDay ? (
        <p className="wgi-activity-end">That is everything the log holds for this view.</p>
      ) : null}
      {cursor === null ? null : (
        <div ref={sentinel} className="wgi-activity-more">
          {log.moreFailed ? (
            <p className="wgi-activity-more-error" data-testid="activity-more-error">
              The next changes could not be loaded.{" "}
              <button type="button" className="wgi-activity-clear" onClick={onMore}>
                Try again
              </button>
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

/* The first day (issue #357, U1): the admin's own sign-in is the first
   entry, so the sentence sits under it rather than in a blank card. */
function ActivityFirstDay() {
  return (
    <ActivityNotice
      testId="activity-empty-first"
      className="wgi-activity-first"
      icon={Activity}
      title="The log fills in as your team works"
      text="Bookings, calls, check-ins, hours and settings changes appear here as they happen, newest first, with the person who made each one."
    />
  );
}

function ActivityEmpty({ log, firstDay }: Readonly<{ log: ActivityReader; firstDay: boolean }>) {
  const { hidden, shown } = log;
  const appointmentsOnly =
    activityHref(shown.filters) === "/admin/audit?category=appointments" && shown.query === "";
  if (firstDay) return <ActivityFirstDay />;
  if (appointmentsOnly) {
    return (
      <ActivityNotice
        testId="activity-empty-appointments"
        icon={Calendar}
        title="No appointment changes yet"
        text="Bookings, check-ins, moves and cancellations appear here as soon as someone makes one."
        action={{ label: "Show everything", onClick: log.clearAll }}
      />
    );
  }
  return (
    <ActivityNotice
      testId="activity-empty-filtered"
      icon={Search}
      title={log.filtered ? "Nothing matches" : "Nothing to show"}
      text={
        hidden > 0
          ? `${hidden.toLocaleString("en-US")} ${hidden === 1 ? "change is" : "changes are"} hidden by these filters.`
          : "No change fits this search and these filters."
      }
      action={{ label: "Clear all", testId: "activity-clear-all", onClick: log.clearAll }}
    />
  );
}

export function ActivityHiddenLine({
  hidden,
  onClear,
}: Readonly<{ hidden: number; onClear: () => void }>) {
  return (
    <p className="wgi-activity-hidden" data-testid="activity-hidden">
      {hidden.toLocaleString("en-US")} hidden by these filters ·{" "}
      <button
        type="button"
        className="wgi-activity-clear"
        data-testid="activity-clear-all"
        onClick={onClear}
      >
        Clear all
      </button>
    </p>
  );
}

/** What the feed holds: a failure, an empty state, or the days. */
export function ActivityFeed({
  log,
  at,
  sentinel,
}: Readonly<{ log: ActivityReader; at: Date; sentinel: RefObject<HTMLDivElement | null> }>) {
  const { failed, loading, rows, shown } = log;
  const quiet = !hasFilters(shown.filters) && shown.query === "" && log.hidden === 0;
  let body;
  if (failed === "unavailable" || failed === "unauthorized") {
    body = (
      <ActivityNotice
        testId="activity-error"
        icon={Activity}
        title="The log could not be loaded"
        text="Nothing was changed. Check the connection, then try again."
        action={{ label: "Try again", onClick: log.retry }}
      />
    );
  } else if (failed === "invalid_command") {
    body = (
      <ActivityNotice
        testId="activity-invalid"
        icon={Search}
        title="That search or filter could not be applied"
        text="A search can hold up to eight words. Shorten it, or clear the filters to see everything."
        action={{ label: "Clear all", onClick: log.clearAll }}
      />
    );
  } else if (rows.length === 0) {
    body = <ActivityEmpty log={log} firstDay={quiet} />;
  } else {
    body = (
      <ActivityDays
        log={log}
        at={at}
        sentinel={sentinel}
        firstDay={quiet && log.cursor === null && rows.every((row) => row.category === "sign_ins")}
      />
    );
  }
  return (
    <section
      className="wgi-activity-feed"
      aria-labelledby="audit-heading"
      aria-busy={loading}
      data-loading={loading ? "" : undefined}
      data-testid="activity-feed"
    >
      {body}
    </section>
  );
}
