import type { ItemTable } from "@/platform/store/table";
import { takeOverTotal } from "@/platform/store/telemetry";

import type { Finding } from "./compare";
import type { Source } from "./source";

/* The counts of anonymous page events. They are not FHIR records: each day's total is an item of
   the telemetry table, taken over once and never added to a second time. */

const SUBJECT = "page event totals";

/** Takes over every total that is not there yet, and compares all of them. A day that is still
 * being counted can only have more by now. */
export async function moveTotals(source: Source, totals: ItemTable): Promise<Finding> {
  const rows = source.rows("analytics_daily");
  const different: string[] = [];
  for (const { day, count, route_template: routeTemplate, ...row } of rows) {
    const counted = {
      event: row.event,
      locale: row.locale,
      deviceClass: row.device_class,
      routeTemplate,
    };
    // One at a time: the table is charged by use, and nobody waits for it.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const kept = await takeOverTotal(counted, { day, count }, totals);
    if (kept < count) different.push([day, ...Object.values(counted)].join(" "));
  }
  return {
    subject: SUBJECT,
    expected: rows.length,
    found: rows.length,
    missing: [],
    unexpected: [],
    different,
  };
}
