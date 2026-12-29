import "server-only";

import { z } from "zod";

import {
  ACTIVITY_PAGE_SIZE,
  activityCursorSchema,
  activityFiltersSchema,
} from "@/domains/activity/contract/activity-contracts";
import type {
  ActivityCursor,
  ActivityPage,
  ActivityRow,
} from "@/domains/activity/contract/activity-contracts";
import {
  readPractice as readOrganization,
  recipientsOf,
} from "@/domains/notifications/server/practice-recipients";
import { readPractice } from "@/domains/scheduling/server/practice";
import { readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";

import {
  conditionsFor,
  isAfter,
  MOST_WORDS,
  narrowed,
  rowHas,
  searchFor,
  upTo,
  wordsIn,
} from "./activity-query";
import type { Viewer } from "./activity-query";
import { readPatientChanges, toRows } from "./activity-rows";
import type { Names, PreparedRow } from "./activity-rows";
import { fromAuditEvent } from "./business-event";
import type { BusinessEvent } from "./business-event";

const inputSchema = z.object({
  filters: activityFiltersSchema,
  cursor: activityCursorSchema,
  limit: z.number().int().min(1).max(100).default(ACTIVITY_PAGE_SIZE),
});

/** Events read at once when the search answers exactly, beyond the page itself. */
const SPARE = 10;
/** Events read at once when only their rows can tell whether they match. */
const SCAN = 200;
/** How many times one page reads on before it is given as it is, with where to go on. */
const MOST_SCANS = 5;

async function readNames(reader: FhirReader, { role }: Viewer): Promise<Names> {
  const [practice, staff, recipients] = await Promise.all([
    readPractice(reader),
    readStaffDirectory(reader),
    role === "admin" ? readOrganization(reader).then((own) => recipientsOf(own)) : [],
  ]);
  return { practice, staff, recipients };
}

interface Reading {
  readonly search: SearchParams;
  readonly names: Names;
  readonly cursor: ActivityCursor;
  readonly limit: number;
  readonly batch: number;
  readonly now: Date;
  readonly wants: (row: PreparedRow) => boolean;
}

/** Reads on from the cursor until a page is full, the log ends, or it has read enough for once. */
async function readRows(
  reader: FhirReader,
  { search, names, cursor, limit, batch, now, wants }: Reading,
): Promise<{ readonly rows: readonly ActivityRow[]; readonly nextCursor: ActivityCursor }> {
  const rows: ActivityRow[] = [];
  const shown: BusinessEvent[] = [];
  let last = cursor;
  let isMore = true;
  for (let scan = 0; isMore && rows.length < limit && scan < MOST_SCANS; scan += 1) {
    // Whether to read on depends on what this batch held.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const found = await reader.first(
      "AuditEvent",
      { ...upTo(search, cursor), _offset: String(scan * batch) },
      batch,
    );
    const place = last;
    const events = found.map((event) => fromAuditEvent(event)).filter((one) => isAfter(one, place));
    const listed = await toRows(reader, events, names, now);
    isMore = found.length === batch;
    for (const { event, rows: own } of listed) {
      if (rows.length >= limit) {
        isMore = true;
        break;
      }
      const wanted = own.filter((prepared) => wants(prepared));
      if (wanted.length > 0) shown.push(event);
      rows.push(...wanted.map(({ row }) => row));
      last = { occurredAt: event.occurredAt, id: event.id };
    }
  }
  const changes = await readPatientChanges(reader, shown);
  return {
    rows: rows.map((row) => {
      const change = changes.get(row.id);
      return change === undefined ? row : { ...row, change };
    }),
    nextCursor: isMore ? last : null,
  };
}

const countOf = async (reader: FhirReader, search: SearchParams) => {
  const { total } = await reader.some(
    "AuditEvent",
    { ...search, _fields: "recorded" },
    { count: 1 },
  );
  return total;
};

/** One page of the Activity log, newest first, of what this person on the staff may see. */
export async function readActivity(
  viewer: Viewer,
  request: z.input<typeof inputSchema>,
  reader?: FhirReader,
  now: Date = new Date(),
): Promise<ActivityPage> {
  const parsed = inputSchema.safeParse(request);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { filters, cursor, limit } = parsed.data;
  const words = wordsIn(filters.query);
  if (words.length > MOST_WORDS) return { ok: false, code: "invalid_command" };
  const { providerId } = filters;

  return answerRead<ActivityPage>(viewer, {
    action: "activity.read",
    reader,
    assemble: async (fhir) => {
      const all = searchFor(viewer, {});
      const asked = searchFor(viewer, filters);
      const names = await readNames(fhir, viewer);
      const { conditions, isPartial } = await conditionsFor(fhir, viewer, names, words);
      const search = asked === null ? null : narrowed(asked, conditions);
      const isFiltered = words.length > 0 || JSON.stringify(asked) !== JSON.stringify(all);
      const [page, visible, matching] = await Promise.all([
        search === null
          ? { rows: [], nextCursor: null }
          : readRows(fhir, {
              search,
              names,
              cursor,
              limit,
              batch: isPartial ? SCAN : limit + SPARE,
              now,
              wants: (prepared) =>
                (providerId === undefined || prepared.providerIds.includes(providerId)) &&
                rowHas(prepared, words),
            }),
        cursor === null && isFiltered && all !== null ? countOf(fhir, all) : 0,
        cursor === null && isFiltered && search !== null ? countOf(fhir, search) : 0,
      ]);
      return {
        ok: true,
        ...page,
        // What a common word leaves out is not known without reading the whole log.
        counts: cursor === null && !isPartial ? { hidden: Math.max(0, visible - matching) } : null,
      };
    },
    shows: ({ rows }) => {
      const count = rows.filter((row) => row.recordHref !== null).length;
      return count === 0 ? null : { count };
    },
  });
}
