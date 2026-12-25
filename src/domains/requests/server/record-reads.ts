import "server-only";

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import {
  CONTACT_COMPLETION_REASON,
  parseContactCompletionResult,
} from "@/domains/requests/contract/contact-completion";
import { REQUEST_TIMES } from "@/domains/requests/contract/intake";
import type { FullRecord } from "@/domains/requests/contract/record";
import {
  normalizeRequestState,
  parseClosureReason,
  parseContactOutcome,
  parseWorkflowCommandKind,
  storedRequestStateSchema,
} from "@/domains/requests/contract/workflow";
import type { HistoryEntry } from "@/domains/requests/contract/workflow";
import { fetchStaffNameMap } from "@/domains/staff/server/staff-identity";
import { serviceClient } from "@/platform/database/service-client";
import type { ServiceClient } from "@/platform/database/service-client";
import { asJsonObject, asJsonString, jsonSchema } from "@/platform/json";

/** Request ids per `.in(...)` filter, which keeps each PostgREST URL short. */
export const FULL_RECORD_BATCH_SIZE = 100;
/** Rows per page; PostgREST caps a response at its `max_rows`. */
const PAGE_ROWS = 1000;

/* Each schema names the columns its select reads, so the two cannot differ. */
const requestRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  location: z.enum(REQUEST_LOCATIONS),
  preferred_time: z.enum(REQUEST_TIMES),
  message: z.string().nullable(),
  created_at: z.string(),
  locale: z.string(),
  source_path: z.string(),
  status: storedRequestStateSchema,
  version: z.union([z.number(), z.string()]),
  follow_up_at: z.string().nullable(),
  record_handoff_at: z.string().nullable(),
  appointment_at: z.string().nullable(),
  closed_at: z.string().nullable(),
  closure_reason: z.string().nullable(),
  legacy_review_required: z.boolean(),
});
type RequestRow = z.infer<typeof requestRowSchema>;

const transitionRowSchema = z.object({
  id: z.string(),
  from_state: z.string(),
  to_state: z.string(),
  command: z.string(),
  actor_email: z.string(),
  occurred_at: z.string(),
  reason_code: z.string().nullable(),
  call_again_at: z.string().nullable(),
  appointment_at: z.string().nullable(),
  compensates_transition_id: z.string().nullable(),
});

const eventRowSchema = z.object({
  id: z.string(),
  type: z.string(),
  recipient: z.string().nullable(),
  status: z.string(),
  meta: jsonSchema,
  created_at: z.string(),
});

const REQUEST_COLUMNS = requestRowSchema.keyof().options.join(",");
const TRANSITION_COLUMNS = `request_id,${transitionRowSchema.keyof().options.join(",")}`;
const EVENT_COLUMNS = `request_id,${eventRowSchema.keyof().options.join(",")}`;

const requestIdRowSchema = z.object({ request_id: z.string() });

function readable<Schema extends z.ZodType>(schema: Schema, rows: readonly unknown[]) {
  return rows.flatMap((row): z.output<Schema>[] => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

type TransitionRow = z.infer<typeof transitionRowSchema>;
type EventRow = z.infer<typeof eventRowSchema>;

/** The history line a transition leaves; none when it names a state or command unknown here. */
function transitionEntry(row: Readonly<TransitionRow>, undone: boolean): HistoryEntry | null {
  const from = normalizeRequestState(row.from_state);
  const to = normalizeRequestState(row.to_state);
  const command = parseWorkflowCommandKind(row.command);
  if (from === null || to === null || command === null) return null;
  const { id, actor_email: actor, occurred_at: at } = row;
  if (command === "undo_latest_transition")
    return { kind: "undo", id, restoredState: to, actor, at };
  if (command === "classify_legacy_closure")
    return { kind: "legacy_classified", id, to, actor, at };
  if (command === "record_contact_and_close") {
    const outcome = parseContactCompletionResult(row.reason_code ?? "");
    if (outcome === null || to !== "closed" || (from !== "new" && from !== "contacted"))
      throw new Error("Invalid contact completion history");
    const closureReason = CONTACT_COMPLETION_REASON;
    return { kind: "contact_completed", id, outcome, closureReason, from, to, undone, actor, at };
  }
  return {
    kind: "transition",
    id,
    command,
    from,
    to,
    closureReason: row.reason_code === null ? null : parseClosureReason(row.reason_code),
    callAgainAt: row.call_again_at,
    appointmentAt: row.appointment_at,
    undone,
    actor,
    at,
  };
}

/** The history line an event leaves; none for the kinds a transition already tells. */
function eventEntry(row: Readonly<EventRow>): HistoryEntry | null {
  const { id, created_at: at } = row;
  const meta = asJsonObject(row.meta);
  const said = (key: string) => (meta === null ? null : asJsonString(meta[key]));
  const actor = said("author_email") ?? "Unknown staff";
  switch (row.type) {
    case "note":
      return { kind: "note", id, text: said("text") ?? "", actor, at };
    case "contact_attempt":
    case "call_outcome": {
      const outcome = parseContactOutcome(said("outcome") ?? "");
      const callAgainAt = said("follow_up_at");
      return outcome === null
        ? null
        : { kind: "contact_attempt", id, outcome, callAgainAt, actor, at };
    }
    case "notification": {
      const accepted = row.status === "accepted";
      return { kind: "delivery", id, recipient: row.recipient ?? "", accepted, at };
    }
    default:
      return null;
  }
}

/**
 * Everything recorded about one request, newest first, from its transitions and events in that
 * order. Skips a line that does not read, and throws on a contact completion that contradicts
 * itself.
 */
function historyOf(
  createdAt: string,
  transitions: readonly unknown[],
  events: readonly unknown[],
): HistoryEntry[] {
  const moves = readable(transitionRowSchema, transitions);
  const facts = readable(eventRowSchema, events);
  const compensated = new Set(moves.map((row) => row.compensates_transition_id));
  const created = asJsonObject(facts.find((row) => row.type === "created")?.meta ?? null);
  const origin = created?.origin === "staff" ? "staff" : "website";
  return [
    { kind: "created", origin, at: createdAt } as const,
    ...moves.map((row) => transitionEntry(row, compensated.has(row.id))),
    ...facts.map(eventEntry),
  ]
    .filter((entry) => entry !== null)
    .toSorted((a, b) => b.at.localeCompare(a.at));
}

/** The full record from rows already read and the staff name map. */
function composeFullRecord(
  row: RequestRow,
  history: readonly HistoryEntry[],
  staffNames: ReadonlyMap<string, string>,
): FullRecord {
  const actorNames: Record<string, string> = {};
  for (const entry of history) {
    if (!("actor" in entry)) continue;
    const email = entry.actor.trim().toLowerCase();
    const name = staffNames.get(email);
    if (name !== undefined) actorNames[email] = name;
  }
  return {
    id: row.id,
    version: Number(row.version),
    state: row.status,
    name: row.name,
    phone: row.phone,
    email: row.email,
    location: row.location,
    preferredTime: row.preferred_time,
    message: row.message,
    createdAt: row.created_at,
    locale: row.locale,
    sourcePath: row.source_path,
    callAgainAt: row.follow_up_at,
    bookingConfirmedAt: row.record_handoff_at,
    appointmentAt: row.appointment_at,
    closedAt: row.closed_at,
    closureReason: row.closure_reason === null ? null : parseClosureReason(row.closure_reason),
    legacyReviewRequired: row.legacy_review_required,
    history,
    actorNames,
  };
}

interface PageResult {
  readonly data: unknown;
  readonly error: unknown;
  readonly count?: number | null;
}

/* Every row a filtered, ordered select matches, page by page. The first page
   asks for an exact count and the read continues until it holds that many
   rows, so a server `max_rows` below PAGE_ROWS cannot silently truncate it.
   A read that comes up short (a row removed mid-read) fails rather than
   returning part of a record. */
async function readEveryRow(
  page: (from: number, to: number) => PromiseLike<PageResult>,
): Promise<unknown[]> {
  const rows: unknown[] = [];
  let expected: number | null = null;
  for (;;) {
    const result = await page(rows.length, rows.length + PAGE_ROWS - 1);
    if (result.error !== null && result.error !== undefined)
      throw new Error("Full record read failed");
    if (expected === null) {
      const count = z.number().int().nonnegative().safeParse(result.count);
      if (!count.success) throw new Error("Full record read failed");
      expected = count.data;
    }
    const parsed = z.array(z.unknown()).safeParse(result.data);
    if (!parsed.success) throw new Error("Full record read failed");
    rows.push(...parsed.data);
    if (rows.length >= expected) return rows;
    if (parsed.data.length === 0) throw new Error("Full record read incomplete");
  }
}

function chunks<T>(values: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < values.length; start += size)
    result.push(values.slice(start, start + size));
  return result;
}

function groupByRequest(rows: readonly unknown[]): Map<string, unknown[]> {
  const grouped = new Map<string, unknown[]>();
  for (const raw of rows) {
    const parsed = requestIdRowSchema.safeParse(raw);
    if (!parsed.success) continue;
    const list = grouped.get(parsed.data.request_id);
    if (list === undefined) grouped.set(parsed.data.request_id, [raw]);
    else list.push(raw);
  }
  return grouped;
}

/* The records for `ids`, in that order, from their `requests` rows: every transition and event
   for the ids, newest first, paged and chunked, plus staff names once. */
async function composeFullRecords(
  ids: readonly string[],
  requests: Promise<readonly unknown[]>,
  db: ServiceClient,
): Promise<FullRecord[]> {
  const readAll = async (
    table: "request_transitions" | "request_events",
    columns: string,
    at: "occurred_at" | "created_at",
  ) => {
    const read = await Promise.all(
      chunks(ids, FULL_RECORD_BATCH_SIZE).map(async (chunk) =>
        readEveryRow((from, to) =>
          db
            .from(table)
            .select(columns, { count: "exact" })
            .in("request_id", chunk)
            .order(at, { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
    );
    return groupByRequest(read.flat());
  };
  const [requestRows, transitions, events, staffNames] = await Promise.all([
    requests,
    readAll("request_transitions", TRANSITION_COLUMNS, "occurred_at"),
    readAll("request_events", EVENT_COLUMNS, "created_at"),
    fetchStaffNameMap(db),
  ]);
  const parsed = z.array(requestRowSchema).safeParse(requestRows);
  if (!parsed.success) throw new Error("Invalid full record");
  const byId = new Map(parsed.data.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (row === undefined) return [];
    const history = historyOf(row.created_at, transitions.get(id) ?? [], events.get(id) ?? []);
    return [composeFullRecord(row, history, staffNames)];
  });
}

/**
 * Many full records in one bounded read: `requests`, transitions and events by id, and staff
 * names once, never one query per request. Records come back in the order of `ids`; an id with
 * no request is left out, so a caller that needs every id compares
 * lengths. Throws when a read fails or a stored row is invalid.
 */
export async function fetchFullRecords(
  ids: readonly string[],
  db: ServiceClient = serviceClient(),
): Promise<FullRecord[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const requests = Promise.all(
    chunks(unique, FULL_RECORD_BATCH_SIZE).map(async (chunk) =>
      readEveryRow((from, to) =>
        db
          .from("requests")
          .select(REQUEST_COLUMNS, { count: "exact" })
          .in("id", chunk)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ),
  );
  return composeFullRecords(
    unique,
    requests.then((rows) => rows.flat()),
    db,
  );
}

/**
 * Every full record whose stored status is one of `states`, oldest first
 * (`created_at`, then `id`), read the same batched way as
 * `fetchFullRecords`. The status packet's read.
 */
export async function fetchFullRecordsByStoredStatus(
  states: readonly string[],
  db: ServiceClient = serviceClient(),
): Promise<FullRecord[]> {
  if (states.length === 0) return [];
  const rows = await readEveryRow((from, to) =>
    db
      .from("requests")
      .select(REQUEST_COLUMNS, { count: "exact" })
      .in("status", [...states])
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  const ids = z.array(z.object({ id: z.string() })).safeParse(rows);
  if (!ids.success) throw new Error("Invalid full record");
  return composeFullRecords(
    ids.data.map((row) => row.id),
    Promise.resolve(rows),
    db,
  );
}
