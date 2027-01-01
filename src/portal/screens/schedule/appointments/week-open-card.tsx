"use client";

import { useId, useState } from "react";

import { Search } from "@/design/icons";
import { Button } from "@/design/ui/button";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  CommandStatus,
} from "@/design/ui/command";
import { useAsyncOptions } from "@/design/ui/controllers";
import { Field, FieldLabel } from "@/design/ui/field";
import { PopoverTitle } from "@/design/ui/popover";
import { OptionSelect } from "@/design/ui/select";
import { searchWeekPatients } from "@/domains/patients/actions";
import { bookOpenTime } from "@/domains/scheduling/actions";
import type { WeekPatient } from "@/domains/scheduling/contract/appointment-card";
import type { GridVisitType } from "@/domains/scheduling/contract/grid-contracts";
import { evaluateOpenFit } from "@/domains/scheduling/placement";
import { appointmentAt, appointmentWhen, practiceTime } from "@/platform/time/week-calendar";
import type { WeekOpenCell } from "@/portal/screens/schedule/grid/schedule-week-model";

import { startClock } from "./week-card-model";
import { CardError, CardFacts, useCommand } from "./week-card-parts";
import type { DoneHandler } from "./week-card-parts";

import "@/portal/screens/schedule/week/schedule-week.css";

const SEARCH_REST_MS = 250;
const SEARCHING = "Searching…";
const NO_MATCH = "No patients match.";
const SEARCH_MIN = 2;

const noFitLine = (time: string, next: { readonly startsAt: string } | null) =>
  next === null
    ? `Doesn't fit at ${time}, and nothing later that day does.`
    : `Doesn't fit at ${time}. The next time that does is ${practiceTime(next.startsAt)}.`;

function visitChoiceOf(cell: Readonly<WeekOpenCell>, picked: string | null) {
  const fallback: GridVisitType = { ...cell.type, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 };
  const options = cell.fitContext.types.length > 0 ? cell.fitContext.types : [fallback];
  const type =
    options.find((each) => each.id === picked) ??
    options.find((each) => each.id === cell.type.id) ??
    fallback;
  const changed = type.id !== cell.type.id;
  const fit = changed
    ? evaluateOpenFit({
        startsAt: Date.parse(cell.startsAt),
        date: cell.date,
        now: Date.now(),
        locationId: cell.locationId,
        type,
        working: cell.fitContext.working,
        otherVisits: cell.fitContext.otherVisits,
      })
    : null;
  return {
    options,
    type,
    fit,
    endsAt: fit === null ? cell.endsAt : fit.endsAt,
    canBook: fit === null || fit.fits,
  };
}

export function OpenTimeCard({
  cell,
  onDone,
}: Readonly<{ cell: WeekOpenCell; onDone: DoneHandler }>) {
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [patient, setPatient] = useState<WeekPatient | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const command = useCommand(onDone);
  const { options, type, fit, endsAt, canBook } = visitChoiceOf(cell, picked);
  const visits = options.map((each) => ({
    value: each.id,
    label: `${each.name} · ${String(each.durationMinutes)} min`,
  }));

  return (
    <section className="wgi-week-card-body" aria-labelledby={titleId}>
      <PopoverTitle id={titleId} className="wgi-week-card-name">
        Book {cell.time}
      </PopoverTitle>
      <CardFacts
        when={appointmentWhen(cell.startsAt, endsAt)}
        provider={cell.providerName}
        location={`${cell.locationName} · ${type.name}`}
      />
      <Field className="wgi-week-card-face">
        <FieldLabel className="wgi-week-card-label">Visit</FieldLabel>
        <OptionSelect items={visits} value={type.id} onChange={setPicked} />
        {fit !== null && !fit.fits ? (
          <p role="status" className="text-[0.75rem] text-amber-800">
            {noFitLine(cell.time, fit.next)}
          </p>
        ) : null}
      </Field>
      {patient === null ? (
        <PatientSearch query={query} onQuery={setQuery} onPick={setPatient} />
      ) : (
        <div className="wgi-week-card-face">
          <p className="rounded-[8px] bg-wgi-band px-[10px] py-2 text-[0.875rem] font-semibold text-wgi-name">
            <span data-ui-redact="patient-name">{patient.name}</span>
          </p>
          {command.error === null ? null : <CardError>{command.error}</CardError>}
          <div className="wgi-week-card-actions">
            <Button
              size="sm"
              className="wgi-week-card-go"
              disabled={command.pending || !canBook}
              onClick={() => {
                command.run(
                  async (idempotencyKey) =>
                    bookOpenTime({
                      idempotencyKey,
                      command: {
                        patientId: patient.id,
                        providerId: cell.providerId,
                        locationId: cell.locationId,
                        appointmentTypeId: type.id,
                        expectedTypeVersion: type.version,
                        start: { date: cell.date, time: startClock(cell.startsAt) },
                      },
                    }),
                  {
                    headline: `${patient.name} is booked`,
                    detail: `${appointmentAt(cell.startsAt)} · ${cell.providerName}, ${cell.locationName}`,
                  },
                );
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

async function findPatients(term: string): Promise<WeekPatient[]> {
  const outcome = await searchWeekPatients(term);
  if (!outcome.ok) throw new Error("The patient search failed.");
  return [...outcome.patients];
}

function PatientSearch({
  query,
  onQuery,
  onPick,
}: Readonly<{
  query: string;
  onQuery: (query: string) => void;
  onPick: (patient: WeekPatient) => void;
}>) {
  const term = query.trim();
  const search = useAsyncOptions(findPatients, {
    query: term,
    debounce: SEARCH_REST_MS,
    minLength: SEARCH_MIN,
    immediate: true,
  });
  const failed = search.status === "error";
  const patients = search.status === "idle" ? search.items : [];
  const status =
    term.length < SEARCH_MIN || failed
      ? ""
      : search.status === "loading"
        ? SEARCHING
        : patients.length === 0
          ? NO_MATCH
          : `${String(patients.length)} ${patients.length === 1 ? "patient" : "patients"}`;

  const type = (typed: string) => {
    onQuery(typed);
    search.setQuery(typed.trim());
  };

  return (
    <Field className="wgi-week-card-face">
      <FieldLabel className="wgi-week-card-label">Patient</FieldLabel>
      <Command filter={false} status={search.status} query={query} onQueryChange={type}>
        <div className="wgi-week-card-search">
          <Search width={16} height={16} />
          <CommandInput
            type="search"
            placeholder="Search by name or phone"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || query === "") return;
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
    </Field>
  );
}
