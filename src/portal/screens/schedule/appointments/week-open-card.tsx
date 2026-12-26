"use client";

import { useEffect, useId, useState } from "react";

import { useAsyncOptions } from "@/design/async-options";
import { Clock, MapPin, Search, User } from "@/design/icons";
import { readWhileLive } from "@/design/live-read";
import { Button } from "@/design/ui/button";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  CommandStatus,
} from "@/design/ui/command";
import { FieldLabel } from "@/design/ui/field";
import { PopoverTitle } from "@/design/ui/popover";
import {
  Select,
  SelectContent,
  SelectOptions,
  SelectTrigger,
  SelectValue,
} from "@/design/ui/select";
import { searchWeekPatients } from "@/domains/patients/actions";
import { bookOpenTime, readOpenTimeFit, readOpenTimeTypes } from "@/domains/scheduling/actions";
import type { OpenTimeFitOutcome } from "@/domains/scheduling/actions";
import type { OpenTimeType, WeekPatient } from "@/domains/scheduling/contract/appointment-card";
import { appointmentAt, appointmentWhen, practiceTime } from "@/platform/time/week-calendar";
import type { WeekOpenCell } from "@/portal/screens/schedule/grid/schedule-week-model";

import { startClock } from "./week-card-model";
import { CardError, useCommand } from "./week-card-parts";
import type { DoneHandler } from "./week-card-parts";

import "@/portal/screens/schedule/week/schedule-week.css";

/* ---- The open-time card ---- */

const SEARCH_REST_MS = 250;
const MINUTE_MS = 60_000;

type FitRead = { readonly typeId: string; readonly outcome: OpenTimeFitOutcome } | null;

function noFitLine(time: string, next: { readonly startsAt: string } | null) {
  return next === null
    ? `Doesn't fit at ${time}, and nothing later that day does.`
    : `Doesn't fit at ${time}. The next time that does is ${practiceTime(next.startsAt)}.`;
}

/** The visit type the card books: the cell's own until another is picked,
   then that type's fit at this start, read from the scheduling service. */
function useVisitChoice(cell: Readonly<WeekOpenCell>) {
  const { providerId, locationId, date, startsAt } = cell;
  const [typeList, setTypeList] = useState<readonly OpenTimeType[] | null | undefined>(undefined);
  const [picked, setPicked] = useState<string | null>(null);
  const [fitRead, setFitRead] = useState<FitRead>(null);

  useEffect(
    () =>
      readWhileLive(readOpenTimeTypes, providerId, (outcome) => {
        setTypeList(outcome?.ok === true ? outcome.types : null);
      }),
    [providerId],
  );

  useEffect(() => {
    if (picked === null || picked === cell.type.id) return undefined;
    return readWhileLive(
      readOpenTimeFit,
      { providerId, locationId, date, appointmentTypeId: picked, startsAt },
      (outcome) => {
        setFitRead({ typeId: picked, outcome: outcome ?? { ok: false, code: "unavailable" } });
      },
    );
  }, [picked, cell.type.id, providerId, locationId, date, startsAt]);

  const fallback: OpenTimeType = {
    id: cell.type.id,
    name: cell.type.name,
    durationMinutes: cell.type.durationMinutes,
    version: cell.type.version,
  };
  const options = typeList ?? [fallback];
  const type =
    options.find((each) => each.id === picked) ??
    options.find((each) => each.id === cell.type.id) ??
    fallback;
  const changed = type.id !== cell.type.id;
  const fit = changed && fitRead?.typeId === type.id ? fitRead.outcome : null;
  const fits = fit?.ok === true && fit.fits;
  let endsAt = cell.endsAt;
  if (changed) {
    endsAt =
      fits && fit.endsAt !== null
        ? fit.endsAt
        : new Date(Date.parse(startsAt) + type.durationMinutes * MINUTE_MS).toISOString();
  }
  return {
    options,
    type,
    fit,
    endsAt,
    listFailed: typeList === null,
    canBook: !changed || fits,
    expectedTypeVersion: fit?.ok === true ? fit.expectedTypeVersion : cell.type.version,
    choose: setPicked,
  };
}

function VisitField({
  choice,
  time,
}: Readonly<{ choice: Readonly<ReturnType<typeof useVisitChoice>>; time: string }>) {
  const visitId = useId();
  const { fit } = choice;
  const visits = choice.options.map((each) => ({
    value: each.id,
    label: `${each.name} · ${String(each.durationMinutes)} min`,
  }));
  return (
    <div className="wgi-week-card-face">
      <FieldLabel htmlFor={visitId} className="wgi-week-card-label">
        Visit
      </FieldLabel>
      <Select
        items={visits}
        value={choice.type.id}
        onValueChange={(typeId) => {
          if (typeId !== null) choice.choose(typeId);
        }}
      >
        <SelectTrigger id={visitId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectOptions items={visits} />
        </SelectContent>
      </Select>
      {choice.listFailed ? (
        <p className="wgi-week-card-quiet">Other visit types couldn&apos;t be loaded.</p>
      ) : null}
      {fit?.ok === true && !fit.fits ? (
        <p role="status" className="wgi-week-card-nofit">
          {noFitLine(time, fit.next)}
        </p>
      ) : null}
      {fit?.ok === false ? (
        <CardError>That time couldn&apos;t be checked. Try again.</CardError>
      ) : null}
    </div>
  );
}

export function OpenTimeCard({
  cell,
  onDone,
}: Readonly<{
  cell: WeekOpenCell;
  onDone: DoneHandler;
}>) {
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [patient, setPatient] = useState<WeekPatient | null>(null);
  const command = useCommand(onDone);
  const choice = useVisitChoice(cell);
  const { type, endsAt, canBook, expectedTypeVersion } = choice;

  function book(chosen: Readonly<WeekPatient>) {
    command.run(
      async (idempotencyKey) =>
        bookOpenTime({
          idempotencyKey,
          command: {
            patientId: chosen.id,
            providerId: cell.providerId,
            locationId: cell.locationId,
            appointmentTypeId: type.id,
            expectedTypeVersion,
            start: { date: cell.date, time: startClock(cell.startsAt) },
          },
        }),
      {
        headline: `${chosen.name} is booked`,
        detail: `${appointmentAt(cell.startsAt)} · ${cell.providerName}, ${cell.locationName}`,
      },
    );
  }

  return (
    <section className="wgi-week-card-body" aria-labelledby={titleId}>
      <PopoverTitle id={titleId} className="wgi-week-card-name">
        Book {cell.time}
      </PopoverTitle>
      <ul className="wgi-week-card-facts">
        <li>
          <Clock width={16} height={16} />
          {appointmentWhen(cell.startsAt, endsAt)}
        </li>
        <li>
          <User width={16} height={16} />
          {cell.providerName}
        </li>
        <li>
          <MapPin width={16} height={16} />
          {cell.locationName} · {type.name}
        </li>
      </ul>
      <VisitField choice={choice} time={cell.time} />
      {patient === null ? (
        <PatientSearch query={query} onQuery={setQuery} onPick={setPatient} />
      ) : (
        <div className="wgi-week-card-face">
          <p className="wgi-week-card-chosen">
            <span data-ui-redact="patient-name">{patient.name}</span>
          </p>
          {command.error === null ? null : <CardError>{command.error}</CardError>}
          <div className="wgi-week-card-actions">
            <Button
              size="sm"
              className="wgi-week-card-go"
              disabled={command.pending || !canBook}
              onClick={() => {
                book(patient);
              }}
            >
              Book {cell.time}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={command.pending}
              onClick={() => {
                command.clear();
                setPatient(null);
              }}
            >
              Change patient
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

const SEARCHING = "Searching…";
const NO_MATCH = "No patients match.";
const SEARCH_MIN = 2;

async function findPatients(term: string): Promise<WeekPatient[]> {
  const outcome = await searchWeekPatients(term);
  if (!outcome.ok) throw new Error("The patient search failed.");
  return [...outcome.patients];
}

/* ---- Patient search: two characters, then a short rest. The card keeps
   the query, so "Change patient" comes back to the same search. The
   arrows walk the list while focus stays in the field, Return picks, and
   Escape clears a query before it closes the card. ---- */

function PatientSearch({
  query,
  onQuery,
  onPick,
}: Readonly<{
  query: string;
  onQuery: (query: string) => void;
  onPick: (patient: WeekPatient) => void;
}>) {
  const searchId = useId();
  const term = query.trim();
  const search = useAsyncOptions(findPatients, {
    query: term,
    debounce: SEARCH_REST_MS,
    minLength: SEARCH_MIN,
    immediate: true,
  });
  const failed = search.status === "error";
  /* Only rows that answer what is typed now can be picked. */
  const patients = search.status === "idle" ? search.items : [];
  /* What the live region says: nothing under two characters or after a
     failed search (the error is its own alert), otherwise the wait, the
     miss, or the count. */
  let status = "";
  if (term.length >= SEARCH_MIN && !failed) {
    if (search.status === "loading") status = SEARCHING;
    else if (patients.length === 0) status = NO_MATCH;
    else status = `${String(patients.length)} ${patients.length === 1 ? "patient" : "patients"}`;
  }

  function type(typed: string) {
    onQuery(typed);
    search.setQuery(typed.trim());
  }

  return (
    <div className="wgi-week-card-face">
      <FieldLabel htmlFor={searchId} className="wgi-week-card-label">
        Patient
      </FieldLabel>
      <Command filter={false} status={search.status} query={query} onQueryChange={type}>
        <div className="wgi-week-card-search">
          <Search width={16} height={16} />
          <CommandInput
            id={searchId}
            type="search"
            placeholder="Search by name or phone"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || query === "") return;
              /* The first Escape clears the query; the card stays. */
              event.preventDefault();
              type("");
            }}
          />
        </div>
        <CommandStatus className="sr-only">{status}</CommandStatus>
        {failed ? <CardError>Patients couldn&apos;t be searched. Try again.</CardError> : null}
        {status === SEARCHING || status === NO_MATCH ? (
          <p className="wgi-week-card-quiet" aria-hidden="true">
            {status}
          </p>
        ) : null}
        <CommandList className="wgi-week-card-patients" aria-label="Patients">
          {patients.map((patient) => (
            <CommandItem
              key={patient.id}
              value={patient.id}
              label={patient.name}
              className="wgi-week-card-patient"
              onSelect={() => {
                onPick(patient);
              }}
            >
              <span data-ui-redact="patient-name">{patient.name}</span>
              {patient.dateOfBirth === null ? null : (
                <span className="wgi-week-card-quiet" data-ui-redact="patient-contact">
                  {patient.dateOfBirth}
                </span>
              )}
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </div>
  );
}
