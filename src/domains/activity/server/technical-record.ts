import "server-only";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import {
  authorEmail,
  displayNameOrEmail,
  readStaffDirectory,
} from "@/domains/staff/server/staff-directory";
import { asJsonString } from "@/platform/json";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { AuditEvent, Stored } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import { token } from "@/platform/medplum/search";
import type { FhirReader, SearchParams } from "@/platform/medplum/search";
import { answerRead } from "@/platform/session/answer-read";

import { fromAuditEvent, idAmong, subjectOf } from "./business-event";
import type { BusinessEvent } from "./business-event";

/* The Technical record: every stored action behind the log, 100 a page, and for each change made
   outside the portal how it ended. Administrators only. */

const PAGE_SIZE = 100;
/** How far into one search the server counts. */
const FARTHEST = 10_000;

export interface TechnicalEntry {
  readonly id: string;
  readonly at: string;
  readonly actor: string;
  readonly action: string;
  readonly entity: string;
  readonly entityId: string | null;
  /** The GitHub account a change was about, and how it ended. */
  readonly outside: { readonly target: string; readonly outcome: string } | null;
}

export interface TechnicalRecordPage {
  readonly ok: true;
  readonly entries: readonly TechnicalEntry[];
  /** Every stored action, not only this page's. */
  readonly total: number;
  readonly totalPages: number;
  /** The actions before this page's first one. */
  readonly offset: number;
}

const EVERY_ACTION: SearchParams = {
  type: token(SYSTEM.audit, "business"),
  _sort: "-date,-_id",
};

/**
 * The events from a place in the record on, and how many there are in all. The server counts only
 * so far into one search, so a place beyond that is counted from the last event it could reach.
 */
async function eventsAt(
  reader: FhirReader,
  place: number,
): Promise<{ readonly total: number; readonly matches: readonly Stored<AuditEvent>[] }> {
  let search = EVERY_ACTION;
  let offset = place;
  let total: number | null = null;
  for (;;) {
    const isFar = offset > FARTHEST;
    // Each search starts from what the one before it reached.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const found = await reader.some("AuditEvent", search, {
      count: isFar ? 1 : PAGE_SIZE,
      offset: Math.min(offset, FARTHEST),
    });
    total ??= found.total;
    const reached = found.matches.at(0);
    if (!isFar || reached === undefined) return { total, matches: isFar ? [] : found.matches };
    const rest: SearchParams = { ...EVERY_ACTION, date: `le${reached.recorded}` };
    const { total: left } = await reader.some("AuditEvent", rest, { count: 1 });
    const passed = found.total - left;
    // So many events in one instant are not something this practice did.
    if (passed <= 0) throw new MedplumFailure("integrity");
    offset -= passed;
    search = rest;
  }
}

const targetOf = ({ details }: BusinessEvent) => asJsonString(details.target_login);

/** Before outcomes had events of their own, the first one held its outcome, once it was known. */
function outcomeWithin({ details }: BusinessEvent): string {
  const outcome = asJsonString(details.outcome);
  return outcome === null || outcome === "pending" ? "unconfirmed" : outcome;
}

/** How the changes made outside the portal ended, by the record that tracks each of them. */
async function readOutcomes(
  reader: FhirReader,
  events: readonly BusinessEvent[],
): Promise<ReadonlyMap<string, string>> {
  const tracked = events.flatMap((event) =>
    targetOf(event) === null ? [] : (idAmong(event, "Basic") ?? []),
  );
  if (tracked.length === 0) return new Map();
  const { matches } = await reader.all("AuditEvent", {
    type: token(SYSTEM.audit, "business"),
    subtype: token(SYSTEM.action, AUDIT_ACTIONS.AUDIT_EXTERNAL_OUTCOME),
    entity: [...new Set(tracked)].map((id) => `Basic/${id}`).join(","),
  });
  return new Map(
    matches
      .map((event) => fromAuditEvent(event))
      .toSorted((a, b) => a.occurredAt.localeCompare(b.occurredAt))
      .flatMap((event) => {
        const outcome = asJsonString(event.details.outcome);
        const id = idAmong(event, "Basic");
        return outcome === null || id === null ? [] : [[id, outcome] as const];
      }),
  );
}

/** One page of everything stored, newest first. */
export async function readTechnicalRecord(
  actor: { readonly id: string },
  page: number,
  reader?: FhirReader,
): Promise<TechnicalRecordPage | { readonly ok: false; readonly code: "unavailable" }> {
  const offset = (page - 1) * PAGE_SIZE;
  return answerRead(actor, {
    action: "activity.technical_record",
    reader,
    assemble: async (fhir) => {
      const [{ total, matches }, staff] = await Promise.all([
        eventsAt(fhir, offset),
        readStaffDirectory(fhir),
      ]);
      const events = matches.map((event) => fromAuditEvent(event));
      const outcomes = await readOutcomes(fhir, events);
      return {
        ok: true as const,
        entries: events.map((event): TechnicalEntry => {
          const { entity, id: entityId } = subjectOf(event);
          const { actor: author } = event;
          const target = targetOf(event);
          const ended = outcomes.get(idAmong(event, "Basic") ?? "");
          return {
            id: event.id,
            at: event.occurredAt,
            actor:
              "service" in author
                ? author.service
                : displayNameOrEmail(staff.names, authorEmail(staff, author)),
            action: event.action,
            entity,
            entityId,
            outside:
              target === null
                ? null
                : {
                    target,
                    outcome: ended ?? outcomeWithin(event),
                  },
          };
        }),
        total,
        totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
        offset,
      };
    },
    shows: ({ entries }) => (entries.length > 0 ? { count: entries.length } : null),
  });
}
