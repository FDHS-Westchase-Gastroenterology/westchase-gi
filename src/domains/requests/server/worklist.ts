import "server-only";

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { ATTENTION_BUCKETS, REQUEST_STATUSES } from "@/domains/requests/contract/workflow";
import type { RequestStatus } from "@/domains/requests/contract/workflow";
import { readStaffDirectory } from "@/domains/staff/server/staff-directory";
import type { FhirReader } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";
import type { Actor } from "@/platform/session/auth";

import { readRows } from "./queue";
import type { WorkedQueueRow } from "./queue";

/* The whole worklist, one page at a time, in the order Home shows it: both read the same rows
   through `readRows`, so they cannot disagree. */

const querySchema = z
  .object({
    /** Part of a name, a phone number or an email address, exactly as written. */
    query: z.string().max(100).default(""),
    location: z.enum(["any", ...REQUEST_LOCATIONS]).default("any"),
    /** The first moment that counts, and the first that no longer does. */
    receivedFrom: z.iso.datetime({ offset: true }).optional(),
    receivedTo: z.iso.datetime({ offset: true }).optional(),
    statuses: z
      .array(z.enum(REQUEST_STATUSES))
      .min(1)
      .default([...REQUEST_STATUSES]),
    buckets: z
      .array(z.enum(ATTENTION_BUCKETS))
      .min(1)
      .default([...ATTENTION_BUCKETS]),
    offset: z.int().nonnegative().default(0),
    limit: z.int().min(1).max(5000).default(50),
    /** Asks where this request stands instead of for a page. */
    neighborOf: z.string().optional(),
  })
  .refine(({ query }) => query === query.trim())
  .refine(
    ({ receivedFrom, receivedTo }) =>
      receivedFrom === undefined ||
      receivedTo === undefined ||
      Date.parse(receivedFrom) < Date.parse(receivedTo),
  );

type Query = z.output<typeof querySchema>;
export type WorklistQuery = Readonly<z.input<typeof querySchema>>;

interface Neighbors {
  readonly prevId: string | null;
  readonly nextId: string | null;
  /** Counted from 1. */
  readonly position: number | null;
}

type WorklistAnswer =
  | {
      readonly ok: true;
      /** How many match every filter. */
      readonly total: number;
      /** How many of each status match the search, the office and the time, whichever statuses
       * and attention groups are asked for. */
      readonly counts: Readonly<Record<RequestStatus, number>>;
      readonly items: readonly WorkedQueueRow[];
      readonly nextOffset: number | null;
      readonly neighbors: Neighbors;
    }
  | { readonly ok: false; readonly code: "invalid_query" | "unavailable" };

const NOWHERE: Neighbors = { prevId: null, nextId: null, position: null };

function matches(row: WorkedQueueRow, { query, location, receivedFrom, receivedTo }: Query) {
  const sought = query.toLowerCase();
  const receivedAt = Date.parse(row.created_at);
  return (
    [row.name, row.phone, row.email ?? ""].some((text) => text.toLowerCase().includes(sought)) &&
    (location === "any" || row.location === location) &&
    (receivedFrom === undefined || receivedAt >= Date.parse(receivedFrom)) &&
    (receivedTo === undefined || receivedAt < Date.parse(receivedTo))
  );
}

function neighborsOf(rows: readonly WorkedQueueRow[], id: string): Neighbors {
  const index = rows.findIndex((row) => row.id === id);
  if (index === -1) return NOWHERE;
  return {
    prevId: index === 0 ? null : (rows.at(index - 1)?.id ?? null),
    nextId: rows.at(index + 1)?.id ?? null,
    position: index + 1,
  };
}

/** One page of the worklist in attention order, over every status unless some are named. */
export async function readRequestWorklist(
  actor: Pick<Actor, "id">,
  input: WorklistQuery,
  now: Date,
  reader?: FhirReader,
): Promise<WorklistAnswer> {
  const parsed = querySchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_query" };
  const query = parsed.data;
  const { offset, limit, neighborOf } = query;
  const statuses = new Set(query.statuses);
  const buckets = new Set(query.buckets);
  return answerRead<WorklistAnswer>(actor, {
    action: "requests.list",
    reader,
    shows: (answer) => (answer.ok ? { count: answer.items.length } : null),
    assemble: async (fhir) => {
      const found = (
        await readRows(fhir, REQUEST_STATUSES, await readStaffDirectory(fhir), now)
      ).filter((row) => matches(row, query));
      const scoped = found.filter(
        ({ status, bucket }) => statuses.has(status) && buckets.has(bucket),
      );
      const holding = (status: RequestStatus) =>
        found.filter((row) => row.status === status).length;
      const end = offset + limit;
      const page = neighborOf === undefined;
      return {
        ok: true,
        total: scoped.length,
        counts: {
          new: holding("new"),
          contacted: holding("contacted"),
          scheduled: holding("scheduled"),
          closed: holding("closed"),
        },
        items: page ? scoped.slice(offset, end) : [],
        nextOffset: page && end < scoped.length ? end : null,
        neighbors: page ? NOWHERE : neighborsOf(scoped, neighborOf),
      };
    },
  });
}
