import "server-only";

import type { z } from "zod";

import {
  dayScheduleDateSchema,
  weekScheduleInputSchema,
} from "@/domains/scheduling/contract/grid-contracts";
import type {
  dayScheduleOutcomeSchema,
  DayProvider,
  WeekDay,
  weekScheduleOutcomeSchema,
} from "@/domains/scheduling/contract/grid-contracts";
import {
  inOrder,
  readCalendar,
  readPatientNames,
  readPractice,
  referenceType,
  visitsWith,
} from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";
import { joined } from "@/platform/time/intervals";
import { datesBetween, isoAt } from "@/platform/time/practice-clock";
import { addDays, practiceDate } from "@/platform/time/week-calendar";

import {
  blockOf,
  countsFor,
  openOn,
  PRACTICE_ZONE,
  refused,
  summaryOf,
  visitDate,
  workedOn,
} from "./grid-parts";
import { readOpenings } from "./openings-read";

/* The Schedule's day and week: who works, who comes, and what is still open. */

type WeekOutcome = z.output<typeof weekScheduleOutcomeSchema>;
type DayOutcome = z.output<typeof dayScheduleOutcomeSchema>;

const bookableCount = ({ providers }: Practice) =>
  providers.filter(({ active, bookable }) => active && bookable).length;

async function assembleWeek(
  reader: FhirReader,
  { weekStart, providerIds }: z.output<typeof weekScheduleInputSchema>,
): Promise<WeekOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const practice = await readPractice(reader);
  const providers = providerIds.flatMap((id) =>
    practice.providers.filter((provider) => provider.id === id && provider.active),
  );
  if (providers.length !== providerIds.length) return refused("provider_unavailable");
  const reference = referenceType(practice.types);
  if (reference === null) return refused("type_unavailable");
  const dates = { first: weekStart, last: addDays(weekStart, 6) };
  const calendar = await readCalendar(reader, practice, dates, visitsWith(providerIds));
  const shown = calendar.visits.filter((visit) => {
    const date = visitDate(visit);
    return date >= dates.first && date <= dates.last;
  });
  const [openings, names] = await Promise.all([
    readOpenings(reader, practice, calendar, { providers, dates, now: now.getTime() }),
    readPatientNames(reader, shown),
  ]);
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    weekStart,
    timeZone: PRACTICE_ZONE,
    activeProviderCount: bookableCount(practice),
    referenceType: summaryOf(reference),
    providers: providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      days: datesBetween(dates.first, dates.last).map((date): WeekDay => {
        const visits = shown.filter(
          (visit) => visit.providerId === provider.id && visitDate(visit) === date,
        );
        const open = openOn(practice, openings.get(provider.id), date);
        return {
          date,
          working: joined(workedOn(provider, practice, calendar, date)).map(({ from, until }) => ({
            from: isoAt(from),
            until: isoAt(until),
          })),
          appointments: visits.map((visit) => {
            const { version: _version, ...block } = blockOf(visit, practice, names);
            return block;
          }),
          open,
          ...countsFor({ date, today }, { visits, open }),
        };
      }),
    })),
  };
}

/** One provider's week, or up to three side by side. */
export async function readWeek(
  actor: Pick<Actor, "id">,
  input: z.input<typeof weekScheduleInputSchema>,
  reader?: FhirReader,
): Promise<WeekOutcome> {
  const parsed = weekScheduleInputSchema.safeParse(input);
  if (!parsed.success) return refused("invalid_command");
  return answerRead<WeekOutcome>(actor, {
    action: "schedule.week",
    reader,
    assemble: async (fhir) => assembleWeek(fhir, parsed.data),
    shows: (answer) =>
      answer.ok
        ? {
            count: answer.providers
              .flatMap(({ days }) => days)
              .reduce((sum, { appointments }) => sum + appointments.length, 0),
          }
        : null,
  });
}

async function assembleDay(reader: FhirReader, date: string): Promise<DayOutcome> {
  const now = new Date();
  const today = practiceDate(now);
  const practice = await readPractice(reader);
  const reference = referenceType(practice.types);
  if (reference === null) return refused("type_unavailable");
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
  const [openings, names] = await Promise.all([
    readOpenings(reader, practice, calendar, { providers: active, dates, now: now.getTime() }),
    readPatientNames(
      reader,
      columns.flatMap(({ visits: own }) => own),
    ),
  ]);
  const officeName = new Map(practice.offices.map(({ id, name }) => [id, name]));
  return {
    ok: true,
    observedAt: now.toISOString(),
    today,
    date,
    timeZone: PRACTICE_ZONE,
    activeProviderCount: bookableCount(practice),
    referenceType: summaryOf(reference),
    providers: columns.map(({ provider, worked, visits: own }): DayProvider => {
      const open = openOn(practice, openings.get(provider.id), date);
      return {
        id: provider.id,
        name: provider.name,
        bookable: provider.bookable,
        working: worked.map(({ from, until, officeId }) => ({
          from: isoAt(from),
          until: isoAt(until),
          locationId: officeId,
          locationName: officeName.get(officeId) ?? "",
        })),
        appointments: own.map((visit) => blockOf(visit, practice, names)),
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
export async function readDay(
  actor: Pick<Actor, "id">,
  date: string,
  reader?: FhirReader,
): Promise<DayOutcome> {
  if (!dayScheduleDateSchema.safeParse(date).success) return refused("invalid_command");
  return answerRead<DayOutcome>(actor, {
    action: "schedule.day",
    reader,
    assemble: async (fhir) => assembleDay(fhir, date),
    shows: (answer) =>
      answer.ok
        ? {
            count: answer.providers.reduce((sum, { appointments }) => sum + appointments.length, 0),
          }
        : null,
  });
}
