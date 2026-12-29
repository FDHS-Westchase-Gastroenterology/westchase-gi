import "server-only";

import type { z } from "zod";

import {
  dayScheduleDateSchema,
  weekScheduleInputSchema,
} from "@/domains/scheduling/contract/grid-contracts";
import type {
  DayProvider,
  DayScheduleOutcome,
  WeekDay,
  WeekScheduleOutcome,
} from "@/domains/scheduling/contract/grid-contracts";
import {
  bookableProviders,
  inOrder,
  readCalendar,
  readPatientNames,
  readPractice,
  referenceType,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import { failed } from "@/platform/medplum/command";
import type { FhirReader } from "@/platform/medplum/search";
import { readerOf } from "@/platform/session/answer-read";
import { datesBetween, isoAt } from "@/platform/time/practice-clock";
import { PRACTICE_TIME_ZONE } from "@/platform/time/time";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

import {
  activeTypesOf,
  blockOf,
  countsFor,
  openOn,
  readOpenings,
  readRequestVersions,
  summaryOf,
  visitDate,
  workedOn,
} from "./grid-parts";

/* The Schedule's day and week: who works, who comes, and what is still open. */

async function assembleWeek(
  reader: FhirReader,
  { weekStart, providerIds }: z.output<typeof weekScheduleInputSchema>,
): Promise<WeekScheduleOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const practice = await readPractice(reader);
  const providers = providerIds.flatMap((id) =>
    practice.providers.filter((provider) => provider.id === id && provider.active),
  );
  if (providers.length !== providerIds.length) return failed("provider_unavailable");
  const reference = referenceType(practice.types);
  if (reference === null) return failed("type_unavailable");
  const dates = { first: weekStart, last: addDays(weekStart, 6) };
  const calendar = await readCalendar(reader, practice, dates, visitsWith(providerIds));
  const shown = calendar.visits.filter((visit) => {
    const date = visitDate(visit);
    return date >= dates.first && date <= dates.last;
  });
  const [openings, names, requestVersions] = await Promise.all([
    readOpenings(reader, practice, calendar, { providers, dates, now: now.getTime() }),
    readPatientNames(reader, shown),
    readRequestVersions(reader, shown),
  ]);
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    weekStart,
    timeZone: PRACTICE_TIME_ZONE,
    activeProviderCount: bookableProviders(practice).length,
    referenceType: summaryOf(reference),
    types: activeTypesOf(practice),
    providers: providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      bookable: provider.bookable,
      typeIds: provider.typeIds,
      days: datesBetween(dates.first, dates.last).map((date): WeekDay => {
        const visits = shown.filter(
          (visit) => visit.providerId === provider.id && visitDate(visit) === date,
        );
        const open = openOn(practice, openings.get(provider.id), date);
        return {
          date,
          working: workedOn(provider, practice, calendar, date).map(
            ({ from, until, officeId }) => ({
              from: isoAt(from),
              until: isoAt(until),
              locationId: officeId,
            }),
          ),
          appointments: visits.map((visit) => blockOf(visit, practice, names, requestVersions)),
          open,
          ...countsFor({ date, today }, { visits, open }),
        };
      }),
    })),
  };
}

/** One provider's week, or up to three side by side. */
export const readWeek = readerOf({
  action: "schedule.week",
  input: weekScheduleInputSchema,
  invalid: failed("invalid_command"),
  assemble: assembleWeek,
  shows: ({ providers }) => ({
    count: providers
      .flatMap(({ days }) => days)
      .reduce((sum, { appointments }) => sum + appointments.length, 0),
  }),
});

async function assembleDay(reader: FhirReader, date: string): Promise<DayScheduleOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const practice = await readPractice(reader);
  const reference = referenceType(practice.types);
  if (reference === null) return failed("type_unavailable");
  const dates = { first: date, last: date };
  const calendar = await readCalendar(reader, practice, dates);
  const visits = calendar.visits.filter((visit) => visitDate(visit) === date);
  const active = inOrder(practice.providers.filter((provider) => provider.active));
  const columns = active
    .map((provider) => ({
      provider,
      worked: workedOn(provider, practice, calendar, date),
      visits: visits.filter(({ providerId }) => providerId === provider.id),
    }))
    // A provider taken off booking who still has visits keeps a column, so that none is hidden.
    .filter(({ worked, visits: own }) => worked.length > 0 || own.length > 0);
  const shown = columns.flatMap(({ visits: own }) => own);
  const [openings, names, requestVersions] = await Promise.all([
    readOpenings(reader, practice, calendar, { providers: active, dates, now: now.getTime() }),
    readPatientNames(reader, shown),
    readRequestVersions(reader, shown),
  ]);
  const officeName = new Map(practice.offices.map(({ id, name }) => [id, name]));
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    date,
    timeZone: PRACTICE_TIME_ZONE,
    activeProviderCount: bookableProviders(practice).length,
    referenceType: summaryOf(reference),
    types: activeTypesOf(practice),
    providers: columns.map(({ provider, worked, visits: own }): DayProvider => {
      const open = openOn(practice, openings.get(provider.id), date);
      return {
        id: provider.id,
        name: provider.name,
        bookable: provider.bookable,
        typeIds: provider.typeIds,
        working: worked.map(({ from, until, officeId }) => ({
          from: isoAt(from),
          until: isoAt(until),
          locationId: officeId,
          locationName: officeName.get(officeId) ?? "",
        })),
        appointments: own.map((visit) => blockOf(visit, practice, names, requestVersions)),
        open,
        ...countsFor({ date, today }, { visits: own, open }),
      };
    }),
    off: active
      .filter(({ id, bookable }) => bookable && !columns.some(({ provider }) => provider.id === id))
      .map(({ id, name }) => ({ id, name })),
  };
}

/** Every provider working one date. */
export const readDay = readerOf({
  action: "schedule.day",
  input: dayScheduleDateSchema,
  invalid: failed("invalid_command"),
  assemble: assembleDay,
  shows: ({ providers }) => ({
    count: providers.reduce((sum, { appointments }) => sum + appointments.length, 0),
  }),
});
