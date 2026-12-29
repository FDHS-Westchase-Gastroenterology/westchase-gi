"use client";

import { toast } from "@ui-sdk/react/toast";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { Plus } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { CALENDAR_DAY_FOCUS } from "@/design/ui/calendar-bounds";
import { SpanCalendar } from "@/design/ui/calendar-pickers";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/design/ui/popover";
import { NARROW_QUERY, useMediaQuery } from "@/design/use-media-query";
import type { SettingsCommand } from "@/domains/scheduling/contract/settings-contracts";

import { appointmentCount, bookedCount, dateRange, isOneDay } from "./settings-model";
import type { DateSpan } from "./settings-model";
import type { SettingsSend } from "./use-settings-command";

/* Adding a run of days off (issue #352): a provider's time off, or an office's closed days. A
   month to pick the run from, what else the caller asks, and before anything is saved a dry run
   that says how many booked appointments fall then. Saving never cancels them. */

/** The days picked, or the prompt to pick them. */
export function SpanLabel({ span, empty }: Readonly<{ span: DateSpan; empty: string }>) {
  return (
    <span aria-live="polite" className="text-[0.875rem] font-semibold text-(--wgi-name-ink)">
      {span.from === "" ? empty : dateRange(span.from, span.to)}
    </span>
  );
}

export function DateSpanPopover<Draft extends DateSpan>({
  trigger,
  triggerLabel,
  title,
  fresh,
  today,
  taken,
  send,
  command,
  isReady,
  submitLabel,
  added,
  children,
}: Readonly<{
  trigger: string;
  triggerLabel?: string;
  title: string;
  fresh: Draft;
  today: string;
  taken: readonly string[];
  send: SettingsSend;
  command: (draft: Draft, dryRun: boolean) => SettingsCommand;
  isReady: (draft: Draft) => boolean;
  submitLabel: (draft: Draft) => string;
  /** The toast once it is saved. */
  added: (draft: Draft) => string;
  /** The other fields. `change` asks again what the days cover; `edit` is for a field that
      doesn't alter the answer. */
  children: (
    draft: Draft,
    actions: Readonly<{ change: (draft: Draft) => void; edit: (draft: Draft) => void }>,
  ) => ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(fresh);
  const [booked, setBooked] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const asked = useRef(0);
  const ready = isReady(draft);
  const narrow = useMediaQuery(NARROW_QUERY);

  /* An answer to an older question is dropped. */
  function change(next: Draft) {
    setDraft(next);
    const ticket = asked.current + 1;
    asked.current = ticket;
    if (!isReady(next)) {
      setBooked(null);
      return;
    }
    void send(command(next, true), { quiet: true }).then((outcome) => {
      if (asked.current !== ticket) return;
      setBooked(outcome.ok ? (outcome.conflicts?.length ?? 0) : null);
    });
  }

  function reset(next: boolean) {
    setOpen(next);
    if (next) return;
    asked.current += 1;
    setDraft(fresh);
    setBooked(null);
  }

  async function add() {
    if (!ready) return;
    setPending(true);
    try {
      const outcome = await send(command(draft, false));
      if (!outcome.ok) return;
      reset(false);
      const covered = outcome.conflicts?.length ?? 0;
      toast.success(added(draft), {
        description:
          covered === 0
            ? undefined
            : `${appointmentCount(covered)} need${covered === 1 ? "s" : ""} a new time.`,
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={reset}>
      <PopoverTrigger className="settings-text-command" aria-label={triggerLabel}>
        <Plus aria-hidden="true" className="size-3.5" />
        {trigger}
      </PopoverTrigger>
      {/* Beside its trigger, held inside the window: above it, a month this
          tall ran over the page's title. A phone has no room beside it, so
          there it opens over the trigger or under it. */}
      <PopoverContent
        side={narrow ? "top" : "left"}
        align={narrow ? "end" : "center"}
        initialFocus={CALENDAR_DAY_FOCUS}
        className="wgi-settings-popover settings-time-off-popover"
      >
        <div className="flex flex-col gap-3 p-[18px] pb-4">
          <PopoverTitle>{title}</PopoverTitle>
          <SpanCalendar
            className="settings-span-calendar"
            from={draft.from}
            to={draft.to}
            today={today}
            off={taken}
            onChange={(from, to) => {
              change({ ...draft, from, to });
            }}
          />
          {children(draft, { change, edit: setDraft })}
          {booked !== null && booked > 0 ? (
            <p role="status" className="settings-notice">
              {bookedCount(booked, isOneDay(draft) ? "this day" : "these days")} They stay booked
              until each has a new time.
            </p>
          ) : null}
        </div>
        <div className="settings-popover-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              reset(false);
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!ready || pending}
            onClick={() => {
              void add();
            }}
          >
            {pending ? "Adding…" : submitLabel(draft)}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
