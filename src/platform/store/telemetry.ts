import "server-only";

import { table } from "./stores";
import type { ItemTable } from "./table";

/** One countable event: fixed words only, never anything a visitor typed or anything about them. */
export interface CountedEvent {
  readonly event: string;
  readonly routeTemplate: string;
  readonly locale: string;
  readonly deviceClass: string;
}

const keyOf = ({ event, routeTemplate, locale, deviceClass }: CountedEvent, day: string) => ({
  dayBucket: day,
  metricKey: [event, routeTemplate, locale, deviceClass].join("#"),
});

/** Adds one to an event's total for a practice day. */
export async function countEvent(
  { event, routeTemplate, locale, deviceClass }: CountedEvent,
  day: string,
  totals: ItemTable = table("telemetry"),
): Promise<void> {
  const counted = { event, routeTemplate, locale, deviceClass };
  await totals.add(keyOf(counted, day), 1, counted);
}

/** Takes over a total that was counted elsewhere, and returns the one that is kept now. A total
 * that is there already stays as it is, so taking it over twice counts nothing twice. */
export async function takeOverTotal(
  { event, routeTemplate, locale, deviceClass }: CountedEvent,
  { day, count }: { readonly day: string; readonly count: number },
  totals: ItemTable = table("telemetry"),
): Promise<number> {
  const counted = { event, routeTemplate, locale, deviceClass };
  const key = keyOf(counted, day);
  if (await totals.create(key, { ...counted, count })) return count;
  return Number((await totals.get(key))?.count ?? 0);
}
