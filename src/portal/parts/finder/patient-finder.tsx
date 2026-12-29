"use client";

import { startTransition, useState } from "react";

import { useAsyncOptions } from "@/design/async-options";
import { Plus, Search, User } from "@/design/icons";
import { Button } from "@/design/ui/button";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  CommandStatus,
} from "@/design/ui/command";
import type { DialogController } from "@/design/ui/controllers";
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@/design/ui/dialog";
import { Kbd } from "@/design/ui/kbd";
import { findSchedulePeople } from "@/domains/patients/actions";
import type { SchedulePeopleOutcome } from "@/domains/patients/actions";
import type { FoundPerson } from "@/domains/patients/contract";
import { formatPhoneForDisplay } from "@/domains/requests/contract/format";

import { countWords, nameParts, SEARCH_MIN, standingLine, startOffer } from "./finder-model";

import "./patient-finder.css";

/* Find patient (issue #356): the one way to a person, from every page. The
   column's field, the rail's and the phone header's glass, / and Command-K
   all open the same sheet under the top of the window. From the second
   character it lists the people whose name starts a word with what was
   typed, or whose phone has the digits: registry patients and the open
   requests no patient is linked to yet. The arrows walk the list while
   focus stays in the field, Return opens the record, and Escape clears the
   field before it closes the sheet. A query that finds nobody offers to
   start a request with the name (or the number) that was typed.

   No motion in the list: it answers a keystroke. The query lives in this
   sheet's state and goes with it: never in the address, storage or
   telemetry. */

const SEARCH_REST_MS = 200;
const SEARCHING = "Searching…";

type PeopleAnswer = Extract<SchedulePeopleOutcome, { ok: true }>;

/** The server's answer for a term: its people, and how many there are in all. */
async function findPeople(term: string): Promise<PeopleAnswer[]> {
  const outcome = await findSchedulePeople(term);
  if (!outcome.ok) throw new Error("The patient search failed.");
  return [outcome];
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

function announce(term: string, view: SearchView): string {
  if (term.length < SEARCH_MIN) return "";
  if (!view.current) return SEARCHING;
  if (view.failed) return "Patients couldn't be searched.";
  return view.nobody ? `No patients matching ${term}.` : countWords(view.total);
}

/** Whether anyone is in the portal at all, asked once, the first time the
    sheet opens, so its first day can say so before anything is typed. */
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

interface FinderHandlers {
  /** Opens what was found; `keyed` when the keyboard chose it. */
  readonly onOpenPerson: (person: FoundPerson, keyed: boolean) => void;
  /** Starts a request with what was typed; `event` is the press behind it. */
  readonly onStartRequest: (typed: string, event: Event) => void;
}

export function PatientFinder({
  controller,
  ...handlers
}: FinderHandlers & Readonly<{ controller: DialogController }>) {
  const { anyone, probe } = useAnyone();
  return (
    <Dialog
      controller={controller}
      onOpenChange={(open) => {
        if (open) probe();
      }}
    >
      <DialogBackdrop className="portal-dialog-backdrop wgi-finder-backdrop" />
      <DialogContent className="wgi-finder" initialFocus="[data-finder-field] input">
        <DialogTitle className="sr-only">Find patient</DialogTitle>
        <FinderSearch
          {...handlers}
          anyone={anyone}
          onDone={() => {
            controller.close();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/* Mounted with the sheet and gone with it, so nothing typed outlives it. */
function FinderSearch({
  anyone,
  onOpenPerson,
  onStartRequest,
  onDone,
}: FinderHandlers & Readonly<{ anyone: boolean | null; onDone: () => void }>) {
  const [query, setQuery] = useState("");
  const term = query.trim();
  const searching = term.length >= SEARCH_MIN;
  /* The last answer stays up while the next one is on its way. */
  const search = useAsyncOptions(findPeople, { debounce: SEARCH_REST_MS, minLength: SEARCH_MIN });
  const failed = search.status === "error";
  const answer = failed || !searching ? undefined : search.items.at(0);
  const current = search.status !== "loading";
  const view: SearchView = {
    current,
    people: answer?.people ?? [],
    total: answer?.total ?? 0,
    nobody: searching && current && answer?.total === 0,
    failed: searching && failed,
    firstDay: anyone === false && !searching,
  };

  function type(typed: string) {
    setQuery(typed);
    search.setQuery(typed.trim());
  }

  function start(typed: string, event: Event) {
    onDone();
    onStartRequest(typed, event);
  }

  return (
    <Command filter={false} status={search.status} query={query} onQueryChange={type}>
      <div className="wgi-finder-field" data-finder-field="">
        <Search width={18} height={18} aria-hidden="true" />
        <CommandInput
          type="search"
          placeholder="Name or phone number"
          aria-label="Find patient"
          maxLength={254}
          autoComplete="off"
          spellCheck={false}
          data-ui-redact="patient-name"
          onKeyDown={(event) => {
            if (event.key === "Escape" && query !== "") {
              // The first Escape clears the field; the next one closes the sheet.
              event.preventDefault();
              event.stopPropagation();
              type("");
              return;
            }
            /* The rows on screen still answer an earlier term until the
               search for this one returns, so Return waits for it rather
               than open someone the typed name no longer finds. */
            if (event.key === "Enter" && searching && !view.current) {
              event.preventDefault();
              return;
            }
            if (event.key === "Enter" && view.nobody) {
              event.preventDefault();
              start(term, event.nativeEvent);
            }
          }}
        />
        <Kbd aria-hidden="true">Esc</Kbd>
      </div>
      <CommandStatus className="sr-only" data-ui-redact="patient-name">
        {announce(term, view)}
      </CommandStatus>
      {view.firstDay ? (
        <FirstDay
          onAdd={(event) => {
            start("", event);
          }}
        />
      ) : null}
      {searching ? (
        <Results
          view={view}
          term={term}
          onPick={(person, keyed) => {
            onDone();
            onOpenPerson(person, keyed);
          }}
          onStart={(event) => {
            start(term, event);
          }}
        />
      ) : null}
    </Command>
  );
}

function Results({
  view,
  term,
  onPick,
  onStart,
}: Readonly<{
  view: SearchView;
  term: string;
  onPick: (person: FoundPerson, keyed: boolean) => void;
  onStart: (event: Event) => void;
}>) {
  const { current, people, total, nobody, failed } = view;
  return (
    <div className="wgi-finder-results" data-stale={current ? undefined : ""}>
      {nobody || failed ? null : (
        <p className="wgi-people-head" aria-hidden="true">
          Patients · {current || people.length > 0 ? total : "…"}
        </p>
      )}
      <CommandList className="wgi-people-list" aria-label="Patients">
        {people.map((person) => (
          <PersonRow
            key={`${person.kind}:${person.id}`}
            person={person}
            query={term}
            onPick={onPick}
          />
        ))}
      </CommandList>
      {!current && people.length === 0 ? <p className="wgi-people-quiet">{SEARCHING}</p> : null}
      {failed ? (
        <p className="wgi-people-quiet" role="alert">
          Patients couldn&apos;t be searched. Try again.
        </p>
      ) : null}
      {nobody ? <NoMatch query={term} onStart={onStart} /> : null}
      {people.length > 0 ? (
        <p className="wgi-people-foot" aria-hidden="true">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> Choose
          </span>
          <span>
            <Kbd>Return</Kbd> Open record
          </span>
        </p>
      ) : null}
    </div>
  );
}

function PersonRow({
  person,
  query,
  onPick,
}: Readonly<{
  person: FoundPerson;
  query: string;
  onPick: (person: FoundPerson, keyed: boolean) => void;
}>) {
  const line = standingLine(person.status);
  return (
    <CommandItem
      value={`${person.kind}:${person.id}`}
      label={person.name}
      className="wgi-people-row"
      onSelect={(_event, { source }) => {
        onPick(person, source === "keyboard");
      }}
    >
      <span className="wgi-people-avatar" data-kind={person.kind} aria-hidden="true">
        <User width={15} height={15} />
      </span>
      <span className="wgi-people-who">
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
        <span className="wgi-people-phone" data-ui-redact="patient-contact">
          {formatPhoneForDisplay(person.phone)}
        </span>
      )}
    </CommandItem>
  );
}

function NoMatch({ query, onStart }: Readonly<{ query: string; onStart: (event: Event) => void }>) {
  const offer = startOffer(query);
  return (
    <div className="wgi-people-none">
      <p className="wgi-people-title" data-ui-redact="patient-name">
        {offer.lead}
      </p>
      <Button
        type="button"
        size="sm"
        className="wgi-people-start"
        data-ui-redact="patient-name"
        onClick={(event) => {
          onStart(event.nativeEvent);
        }}
      >
        <Plus data-icon="inline-start" aria-hidden="true" />
        {offer.action}
        <Kbd aria-hidden="true">Return</Kbd>
      </Button>
    </div>
  );
}

function FirstDay({ onAdd }: Readonly<{ onAdd: (event: Event) => void }>) {
  return (
    <div className="wgi-people-none">
      <p className="wgi-people-title">No patients yet</p>
      <Button
        type="button"
        size="sm"
        className="wgi-people-start"
        onClick={(event) => {
          onAdd(event.nativeEvent);
        }}
      >
        <Plus data-icon="inline-start" aria-hidden="true" />
        Add request
      </Button>
    </div>
  );
}
