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

/** Adds one to an event's total for a practice day. */
export async function countEvent(
  { event, routeTemplate, locale, deviceClass }: CountedEvent,
  day: string,
  totals: ItemTable = table("telemetry"),
): Promise<void> {
  const metricKey = [event, routeTemplate, locale, deviceClass].join("#");
  await totals.add({ dayBucket: day, metricKey }, 1, {
    event,
    routeTemplate,
    locale,
    deviceClass,
  });
}
