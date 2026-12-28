import "server-only";

import { MedplumFailure } from "@/platform/medplum/failure";
import type { FhirReader } from "@/platform/medplum/search";
import { holds, joined, overlaps } from "@/platform/time/intervals";
import type { Span } from "@/platform/time/intervals";
import {
  dayEnd,
  daySpan,
  dayStart,
  datesBetween,
  MINUTE_MS,
  wallTime,
} from "@/platform/time/practice-clock";
import { addDays } from "@/platform/time/week-calendar";

import { reservationFor, takenAt, windowOn, rowsOn } from "./hours-rules";
import type { Hours, Timing } from "./model";
import { marksOn, startsAt } from "./openings";
import type { Office } from "./records/office-record";
import type { Provider } from "./records/provider-record";
import type { Visit } from "./records/visit-record";
import type { VisitType } from "./records/visit-type-record";

/* Open times come from Medplum's own `$find`, and are checked against the same records read
   directly. Medplum knows nothing of three rules the practice has: a visit fits inside one window
   even when two touch, a time the clock shows twice cannot be named, and staff may be shown a finer
   grid than the one the practice books on. Those are applied here, over the same data. When the two
   disagree about anything else, one of them is wrong and no time is offered at all. */

/** `$find` answers for at most 31 days, and a search reaches a little past the days asked for. */
const DAYS_PER_SEARCH = 28;
/** One page of searches at a time, so a month of the whole practice does not arrive at once. */
const SEARCHES_AT_ONCE = 6;

export interface OpenTimesQuery {
  readonly provider: Provider;
  readonly office: Office;
  readonly type: VisitType;
  readonly hours: Hours;
  readonly closed: ReadonlySet<string>;
  /** The provider's visits near the dates, at any office. */
  readonly visits: readonly Visit[];
  readonly first: string;
  readonly last: string;
}

export interface OpenTimesOptions {
  /** How far apart the starts offered are. */
  readonly step: number;
  /** How far apart the practice books, which is the grid Medplum searches. */
  readonly bookingInterval: number;
  readonly now: number;
  /** The visit being moved, whose own time counts as free. */
  readonly moved?: Visit;
  /** The timing it was booked under, when it keeps that and not its type's. */
  readonly timing?: Timing;
}

/** What a visit holds of its provider's time. */
export const heldBy = (visit: Visit): Span => reservationFor(Date.parse(visit.startsAt), visit);

const sameTiming = (a: Timing, b: Timing) =>
  a.durationMinutes === b.durationMinutes &&
  a.bufferBeforeMinutes === b.bufferBeforeMinutes &&
  a.bufferAfterMinutes === b.bufferAfterMinutes;

/** One search: the schedules to ask about, and the windows this app expects them to hold. */
interface Search {
  readonly hoursScheduleId: string;
  readonly windows: readonly Span[];
  /** The part of the dates the schedule holds for. */
  readonly within: Span;
}

/** The dates as stretches short enough for one search. */
function stretches(first: string, last: string): readonly Span[] {
  const found: Span[] = [];
  for (let from = first; from <= last; from = addDays(from, DAYS_PER_SEARCH)) {
    const until = addDays(from, DAYS_PER_SEARCH - 1);
    found.push({ from: dayStart(from), until: dayEnd(until < last ? until : last) });
  }
  return found;
}

/** The schedules of a provider that open time at an office in a stretch of days. */
function searchesIn(query: OpenTimesQuery, stretch: Span): readonly Search[] {
  const { provider, office, hours } = query;
  const weekly = provider.periods.flatMap((schedule) => {
    const { start, end } = schedule.planningHorizon ?? {};
    if (schedule.active !== true || start === undefined) return [];
    const within = {
      from: Math.max(Date.parse(start), stretch.from),
      until: Math.min(end === undefined ? stretch.until : Date.parse(end), stretch.until),
    };
    if (within.from >= within.until) return [];
    // A window at the edge may touch one just past it, which Medplum reads as one.
    const windows = datesBetween(
      addDays(wallTime(within.from).date, -1),
      addDays(wallTime(within.until).date, 2),
    )
      .filter((date) => {
        const midnight = dayStart(date);
        return midnight >= Date.parse(start) && (end === undefined || midnight < Date.parse(end));
      })
      .flatMap((date) =>
        rowsOn(provider.hours, date)
          .filter((row) => row.officeId === office.id)
          .map((row) => windowOn(date, row)),
      );
    return windows.length === 0 ? [] : [{ hoursScheduleId: schedule.id, windows, within }];
  });
  const extra = hours.exceptions.filter(
    (exception) =>
      exception.kind === "available" &&
      exception.officeId === office.id &&
      overlaps(exception, stretch),
  );
  return extra.length === 0
    ? weekly
    : [...weekly, { hoursScheduleId: provider.extras.id, windows: extra, within: stretch }];
}

/** The starts Medplum should answer with: its own rule, over what this app read. */
function expected(
  { office, hours, closed, type }: OpenTimesQuery,
  { windows, within }: Search,
  { bookingInterval, held }: { readonly bookingInterval: number; readonly held: readonly Span[] },
): readonly number[] {
  const open = joined(windows);
  const taken = joined([...held, ...takenAt(hours, office.id)]);
  const shut = [...closed].map((date) => daySpan(date));
  const last = wallTime(within.until - MINUTE_MS).date;
  return datesBetween(wallTime(within.from).date, last)
    .flatMap((date) => marksOn(date, bookingInterval))
    .filter((mark) => {
      const reservation = reservationFor(mark, type);
      const visit = { from: mark, until: mark + type.durationMinutes * MINUTE_MS };
      return (
        open.some((window) => holds(window, reservation)) &&
        !taken.some((span) => overlaps(span, reservation)) &&
        !shut.some((span) => overlaps(span, visit))
      );
    });
}

/** Asks Medplum, again for each half when an answer is too long to be whole. */
async function found(
  reader: FhirReader,
  { type, office, provider }: OpenTimesQuery,
  { hoursScheduleId, within }: Search,
  moved: Visit | undefined,
): Promise<readonly number[]> {
  const serviceId = type.services.get(office.id)?.id;
  if (serviceId === undefined) throw new MedplumFailure("integrity");
  const search = async (span: Span): Promise<readonly number[]> => {
    const reach = reservationFor(span.from, type);
    const { starts, isFull } = await reader.openStarts({
      serviceId,
      scheduleIds: [hoursScheduleId, provider.calendar.id, office.schedule.id],
      // A search leaves out a start whose preparation or end lies outside it.
      from: reach.from,
      until: span.until + (reach.until - span.from),
      ignoredAppointmentId: moved?.id ?? null,
    });
    if (!isFull) return starts.filter((start) => start >= span.from && start < span.until);
    const first = wallTime(span.from).date;
    const last = wallTime(span.until - MINUTE_MS).date;
    const days = datesBetween(first, last);
    if (days.length === 1) throw new MedplumFailure("integrity");
    const middle = dayStart(days[Math.floor(days.length / 2)]);
    const halves = await Promise.all([
      search({ from: span.from, until: middle }),
      search({ from: middle, until: span.until }),
    ]);
    return halves.flat();
  };
  return search(within);
}

const sameStarts = (a: readonly number[], b: readonly number[]) => {
  const others = new Set(b);
  return new Set(a).size === others.size && a.every((start) => others.has(start));
};

/** Runs jobs a few at a time and answers in their order. */
async function inBatches<Job, Answer>(
  jobs: readonly Job[],
  run: (job: Job) => Promise<Answer>,
): Promise<readonly Answer[]> {
  const answers: Answer[] = [];
  for (let start = 0; start < jobs.length; start += SEARCHES_AT_ONCE) {
    // The server answers a few searches at a time; the next few wait for them.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    answers.push(...(await Promise.all(jobs.slice(start, start + SEARCHES_AT_ONCE).map(run))));
  }
  return answers;
}

/**
 * The open starts for each query, in the order given. A type out of use, and a visit moved with the
 * timing it was booked under after its type changed, are questions Medplum cannot be asked; those
 * are answered from the records alone.
 */
export async function openTimes(
  reader: FhirReader,
  queries: readonly OpenTimesQuery[],
  { step, bookingInterval, now, moved, timing }: OpenTimesOptions,
): Promise<readonly (readonly number[])[]> {
  const today = wallTime(now).date;
  const heldIn = ({ visits }: OpenTimesQuery) =>
    visits.filter((visit) => visit.id !== moved?.id).map((visit) => heldBy(visit));
  const jobs = queries.flatMap((query) => {
    const { type, provider, office, first, last } = query;
    const isAskable =
      type.active &&
      provider.active &&
      provider.bookable &&
      office.active &&
      (timing === undefined || sameTiming(timing, type));
    if (!isAskable) return [];
    return stretches(first < today ? today : first, last).flatMap((stretch) =>
      searchesIn(query, stretch).map((search) => ({ query, search })),
    );
  });
  await inBatches(jobs, async ({ query, search }) => {
    const starts = await found(reader, query, search, moved);
    const own = expected(query, search, { bookingInterval, held: heldIn(query) });
    if (!sameStarts(starts, own)) throw new MedplumFailure("integrity");
  });
  return queries.map((query) => {
    const { hours, office, closed, type, first, last } = query;
    const dates = datesBetween(first < today ? today : first, last);
    return startsAt({ hours, officeId: office.id, closed, held: heldIn(query) }, timing ?? type, {
      dates,
      step,
      now,
    });
  });
}
