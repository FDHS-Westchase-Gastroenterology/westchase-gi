"use client";

import { startTransition, useId, useRef, useState } from "react";

import { Plus, Search, User } from "@/design/icons";
import { Button } from "@/design/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
} from "@/design/ui/combobox";
import { useAsyncOptions } from "@/design/ui/controllers";
import { findSchedulePeople } from "@/domains/patients/actions";
import type { SchedulePeopleOutcome } from "@/domains/patients/actions";
import type { FoundPerson } from "@/domains/patients/contract";
import { formatPhoneForDisplay } from "@/domains/requests/contract/format";

import { useSchedulePeople } from "./schedule-people";
import {
  countWords,
  nameParts,
  SEARCH_MIN,
  standingLine,
  startOffer,
} from "./schedule-search-model";

import "@/portal/screens/schedule/schedule.css";

/* The Schedule's search (issue #356), in the toolbar on Day, Week and
   Month; / focuses it. From the second character it lists the people
   whose name starts a word with what was typed, or whose phone has the
   digits, under PATIENTS · N: registry patients and the open requests no
   patient is linked to yet. The arrows walk the list while focus stays in
   the field, Return opens the record, and Escape clears the field before
   it leaves it. A query that finds nobody offers to start a request with
   the name (or the number) that was typed, and on the portal's first day,
   with nobody in it yet, the field says so as soon as it is focused.

   No motion: the popup answers a keystroke, and keyboard-initiated
   actions never animate. The query stays in
   this component's state: never in the address, storage or telemetry. */

const SEARCH_REST_MS = 200;
const SEARCHING = "Searching…";

type PeopleAnswer = Extract<SchedulePeopleOutcome, { ok: true }>;

/** The server's answer for a term: its people, and how many there are in all. */
async function findPeople(term: string): Promise<PeopleAnswer[]> {
  const outcome = await findSchedulePeople(term);
  if (!outcome.ok) throw new Error("The patient search failed.");
  return [outcome];
}

function announce(term: string, view: SearchView): string {
  if (term.length < SEARCH_MIN) return "";
  if (!view.current) return SEARCHING;
  if (view.failed) return "Patients couldn't be searched.";
  return view.nobody ? `No patients matching ${term}.` : countWords(view.total);
}

interface SearchView {
  /** The answer on screen is for what is typed now. */
  readonly current: boolean;
  readonly people: readonly FoundPerson[];
  readonly total: number;
  readonly nobody: boolean;
  readonly failed: boolean;
  /** Nobody is in the portal yet and nothing is typed. */
  readonly firstDay: boolean;
}

/** Whether anyone is in the portal at all, asked once on the first focus so
    its first day can say so before anything is typed. */
function useAnyone() {
  const [anyone, setAnyone] = useState<boolean | null>(null);
  function probe() {
    if (anyone !== null) return;
    startTransition(async () => {
      try {
        const outcome = await findSchedulePeople("");
        setAnyone(outcome.ok ? outcome.anyone : true);
      } catch {
        setAnyone(true);
      }
    });
  }
  return { anyone, probe };
}

export function ScheduleSearch() {
  const { openPerson, startRequest } = useSchedulePeople();
  const fieldId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const term = query.trim();
  const searching = term.length >= SEARCH_MIN;
  const { anyone, probe } = useAnyone();
  /* The last answer stays up while the next one is on its way. */
  const search = useAsyncOptions(findPeople, { debounce: SEARCH_REST_MS, minLength: SEARCH_MIN });
  const failed = search.status === "error";
  const answer = failed ? undefined : search.items.at(0);
  const current = search.status !== "loading";
  const view: SearchView = {
    current,
    people: answer?.people ?? [],
    total: answer?.total ?? 0,
    nobody: current && answer?.total === 0,
    failed,
    firstDay: anyone === false && !searching,
  };
  const shown = open && (searching || view.firstDay);

  function type(typed: string) {
    setQuery(typed);
    search.setQuery(typed.trim());
  }

  function start(typed: string, event: Event) {
    setOpen(false);
    type("");
    startRequest(typed, event);
  }

  return (
    <Combobox<FoundPerson>
      filter={false}
      status={search.status}
      autoHighlight="always"
      open={shown}
      onOpenChange={(next) => {
        setOpen(next);
      }}
      itemToLabel={(person) => person.name}
      itemToValue={(person) => `${person.kind}:${person.id}`}
      query={query}
      onQueryChange={(typed) => {
        type(typed);
        setOpen(true);
      }}
      value={null}
      onValueChange={(person, { source }) => {
        if (person === null) return;
        setOpen(false);
        type("");
        /* A choice made from the keyboard opens what it chose at once. */
        openPerson(person, source === "keyboard");
      }}
    >
      <div className="wgi-schedule-search" data-schedule-search={fieldId}>
        <Search width={18} height={18} aria-hidden="true" />
        <ComboboxInput
          ref={input}
          type="search"
          motion="none"
          placeholder="Search patients"
          aria-label="Search patients"
          maxLength={254}
          autoComplete="off"
          spellCheck={false}
          data-ui-redact="patient-name"
          onFocus={() => {
            probe();
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // The first Escape clears the field; the next one leaves it.
              event.preventDefault();
              if (query !== "") type("");
              else {
                setOpen(false);
                input.current?.blur();
              }
              return;
            }
            /* The rows on screen still answer an earlier term until the
               search for this one returns, so Return waits for it rather
               than open someone the typed name no longer finds. */
            if (event.key === "Enter" && !view.current) {
              event.preventDefault();
              return;
            }
            if (event.key === "Enter" && view.nobody) {
              event.preventDefault();
              start(term, event.nativeEvent);
            }
          }}
        />
      </div>
      <ComboboxStatus className="sr-only" data-ui-redact="patient-name">
        {open ? announce(term, view) : ""}
      </ComboboxStatus>
      <ComboboxContent anchor={`[data-schedule-search="${fieldId}"]`} className="wgi-people-popup">
        {view.firstDay ? (
          <SearchEmpty
            className="wgi-people-first"
            title="No patients yet"
            lead="People appear here once a request comes in from the website or someone is booked on the schedule. Search finds them by name or phone number."
            action="Add request…"
            onAction={(event) => {
              start("", event);
            }}
          />
        ) : (
          <Results
            view={view}
            term={term}
            onStart={(event) => {
              start(term, event);
            }}
          />
        )}
      </ComboboxContent>
    </Combobox>
  );
}

function Results({
  view,
  term,
  onStart,
}: Readonly<{ view: SearchView; term: string; onStart: (event: Event) => void }>) {
  const { current, people, total, nobody, failed } = view;
  return (
    <>
      <p className="wgi-people-head" aria-hidden="true">
        Patients · {current || people.length > 0 ? total : "…"}
      </p>
      <ComboboxList
        className="flex max-h-[min(24rem,calc(var(--available-height)-6rem))] flex-col gap-[2px] px-1.5 pt-0 pb-1.5"
        aria-label="Patients"
      >
        {people.map((person) => (
          <PersonRow key={`${person.kind}:${person.id}`} person={person} query={term} />
        ))}
      </ComboboxList>
      {!current && people.length === 0 ? (
        <p className="px-4 pt-2 pb-3.5 text-[0.875rem] text-wgi-muted">{SEARCHING}</p>
      ) : null}
      {failed ? (
        <p className="px-4 pt-2 pb-3.5 text-[0.875rem] text-wgi-muted" role="alert">
          Patients couldn&apos;t be searched. Try again.
        </p>
      ) : null}
      {nobody ? (
        <SearchEmpty
          className="wgi-people-none"
          title="Not in the portal yet?"
          lead={startOffer(term).lead}
          action={startOffer(term).action}
          primary
          redact
          onAction={onStart}
        />
      ) : null}
      {people.length > 0 || nobody ? (
        <p
          className="flex gap-4 border-t border-wgi-rule px-4 py-2.5 text-[0.75rem] text-wgi-muted"
          aria-hidden="true"
        >
          {nobody ? (
            <span>Return to start the request</span>
          ) : (
            <>
              <span>↑↓ to choose</span>
              <span>Return to open the record</span>
            </>
          )}
        </p>
      ) : null}
    </>
  );
}

function PersonRow({ person, query }: Readonly<{ person: FoundPerson; query: string }>) {
  const line = standingLine(person.status);
  return (
    <ComboboxItem<FoundPerson> value={person} className="wgi-people-row">
      <span
        className="grid size-8 flex-none place-items-center rounded-full bg-(--wgi-track) text-wgi-muted"
        data-kind={person.kind}
        aria-hidden="true"
      >
        <User width={15} height={15} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="wgi-people-name" data-ui-redact="patient-name">
          {nameParts(person.name, query).map((part, index) =>
            part.matched ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>,
          )}
        </span>
        <span className="wgi-people-line" data-tone={line.tone}>
          {line.text}
        </span>
      </span>
      {person.phone === null ? null : (
        <span
          className="flex-none text-[0.8125rem] text-wgi-muted tabular-nums"
          data-ui-redact="patient-contact"
        >
          {formatPhoneForDisplay(person.phone)}
        </span>
      )}
    </ComboboxItem>
  );
}

function SearchEmpty({
  className,
  title,
  lead,
  action,
  primary = false,
  redact = false,
  onAction,
}: Readonly<{
  className: string;
  title: string;
  lead: string;
  action: string;
  primary?: boolean;
  redact?: boolean;
  onAction: (event: Event) => void;
}>) {
  return (
    <div className={className}>
      <p className="font-bold text-wgi-name">{title}</p>
      <p
        className="mt-0 mb-2.5 text-[0.875rem] leading-[1.35] text-wgi-muted"
        data-ui-redact={redact ? "patient-name" : undefined}
      >
        {lead}
      </p>
      <Button
        type="button"
        variant="outline"
        className={`wgi-cmd ${primary ? "wgi-cmd-primary " : ""}wgi-people-start`}
        data-ui-redact={redact ? "patient-name" : undefined}
        onClick={(event) => {
          onAction(event.nativeEvent);
        }}
      >
        {primary ? <Plus width={16} height={16} aria-hidden="true" /> : null}
        {action}
      </Button>
    </div>
  );
}
