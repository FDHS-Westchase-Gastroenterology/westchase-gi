import "server-only";

import { openTimes } from "@/domains/scheduling/server/discovery";
import type { OpenTimesQuery } from "@/domains/scheduling/server/discovery";
import { inTurn } from "@/domains/scheduling/server/openings";
import type { Opening } from "@/domains/scheduling/server/openings";
import { closedDates, hoursOf, referenceType } from "@/domains/scheduling/server/practice";
import type { Calendar, Practice } from "@/domains/scheduling/server/practice";
import type { Office } from "@/domains/scheduling/server/records/office-record";
import type { Provider } from "@/domains/scheduling/server/records/provider-record";
import type { VisitType } from "@/domains/scheduling/server/records/visit-type-record";
import type { FhirReader } from "@/platform/medplum/search";
import { overlaps } from "@/platform/time/intervals";
import { dayEnd, dayStart } from "@/platform/time/practice-clock";

/** The dates a view covers, both included. */
export interface Dates {
  readonly first: string;
  readonly last: string;
}

/** Whether a provider has any time at an office on some dates, open or not. */
export function isAt(
  provider: Provider,
  { id: officeId }: Pick<Office, "id">,
  calendar: Calendar,
  { first, last }: Dates,
): boolean {
  const span = { from: dayStart(first), until: dayEnd(last) };
  return (
    provider.hours.some(
      (row) =>
        row.officeId === officeId &&
        row.validFrom <= last &&
        (row.validTo === null || row.validTo >= first),
    ) ||
    hoursOf(provider, calendar).exceptions.some(
      (exception) =>
        exception.kind === "available" &&
        exception.officeId === officeId &&
        overlaps(exception, span),
    )
  );
}

/** What one provider's open times at one office depend on. */
export const queryFor = (
  { provider, office, type }: Pick<OpenTimesQuery, "office" | "provider" | "type">,
  calendar: Calendar,
  { first, last }: Dates,
): OpenTimesQuery => ({
  provider,
  office,
  type,
  hours: hoursOf(provider, calendar),
  closed: closedDates(calendar, office.id),
  visits: calendar.visits.filter(({ providerId }) => providerId === provider.id),
  first,
  last,
});

/** A provider's openings, each for the shortest type they see. */
export interface Openings {
  readonly type: VisitType;
  readonly openings: readonly Opening[];
}

/**
 * How much more each provider could take on some dates: openings that could all be booked, one
 * after another, whichever office they are at.
 */
export async function readOpenings(
  reader: FhirReader,
  practice: Practice,
  calendar: Calendar,
  {
    providers,
    dates,
    now,
  }: { readonly providers: readonly Provider[]; readonly dates: Dates; readonly now: number },
): Promise<ReadonlyMap<string, Openings>> {
  const { bookingInterval } = practice.configuration;
  const asked = providers
    .filter(({ active, bookable }) => active && bookable)
    .flatMap((provider) => {
      const type = referenceType(practice.types.filter(({ id }) => provider.typeIds.includes(id)));
      return type === null ? [] : [{ provider, type }];
    });
  const queries = asked.flatMap(({ provider, type }) =>
    practice.offices
      .filter((office) => office.active && isAt(provider, office, calendar, dates))
      .map((office) => queryFor({ provider, office, type }, calendar, dates)),
  );
  const starts = await openTimes(reader, queries, { step: bookingInterval, bookingInterval, now });
  return new Map(
    asked.map(({ provider, type }) => {
      const open = queries.flatMap((query, index) =>
        query.provider.id === provider.id
          ? starts[index].map((startsAt) => ({ officeId: query.office.id, startsAt }))
          : [],
      );
      return [provider.id, { type, openings: inTurn(open, type, bookingInterval) }];
    }),
  );
}
