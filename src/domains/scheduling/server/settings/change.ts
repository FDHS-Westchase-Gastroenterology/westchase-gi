import type {
  SettingsAdjusted,
  SettingsCommand,
  SettingsCommandOutcome,
  SettingsConflict,
} from "@/domains/scheduling/contract/settings-contracts";
import type { Exception } from "@/domains/scheduling/server/model";
import type { Practice } from "@/domains/scheduling/server/practice";
import type { ProviderRecord } from "@/domains/scheduling/server/records/provider-record";
import { asJsonArray, asJsonObject } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { refuse } from "@/platform/medplum/command";
import type { CommandState } from "@/platform/medplum/command";
import { isoAt } from "@/platform/time/practice-clock";

/* What every change to the settings has in common: what it is decided from, and what it leaves for
   its answer, its receipt and the activity log. */

export type CommandOf<Kind extends SettingsCommand["kind"]> = Extract<
  SettingsCommand,
  { readonly kind: Kind }
>;

export interface SettingsState extends Pick<CommandState, "now" | "reader" | "tx"> {
  readonly practice: Practice;
  /** The practice's own date. */
  readonly today: string;
}

/** A provider whose hours an office change moved. */
export interface Moved {
  readonly providerId: string;
  readonly version: number;
  readonly before: JsonObject;
  readonly after: JsonObject;
}

/** A change that has been put into the transaction. */
export interface Applied {
  readonly entity: "appointment_type" | "location" | "practice" | "provider";
  readonly id: string;
  /** The records it is about. */
  readonly about: readonly string[];
  /** The version of the part the command names, which the answer gives. */
  readonly partVersion: number;
  readonly version: number;
  /** Null for something new. */
  readonly before: JsonObject | null;
  readonly after: JsonObject;
  readonly conflicts?: readonly SettingsConflict[];
  readonly adjusted?: SettingsAdjusted;
  readonly moved?: readonly Moved[];
}

interface Refusal {
  readonly refuse: SettingsCommandOutcome;
}

export type Settled = Applied | Refusal;

/**
 * The record a change names. A change that says which version it was made from gives the part it
 * read as well, and is refused once somebody has changed that part since.
 */
export function find<T extends { readonly id: string }>(
  records: readonly T[],
  command: { readonly id: string | null },
): Refusal | T;
export function find<
  T extends { readonly id: string } & Readonly<Record<Part, number>>,
  Part extends string,
>(
  records: readonly T[],
  command: { readonly id: string | null; readonly expectedVersion: string | null },
  part: Part,
): Refusal | T;
export function find<
  T extends { readonly id: string } & Readonly<Record<Part, number>>,
  Part extends string = never,
>(
  records: readonly T[],
  command: { readonly id: string | null; readonly expectedVersion?: string | null },
  part?: Part,
): Refusal | T {
  const current = records.find(({ id }) => id === command.id);
  if (current === undefined) return refuse("not_found");
  return part === undefined || String(current[part]) === command.expectedVersion
    ? current
    : refuse("stale_version", current[part]);
}

/** What a change to somebody's hours runs into, and the hours it would take with it. */
interface Found {
  readonly conflicts: readonly SettingsConflict[];
  readonly adjusted?: SettingsAdjusted;
}

/** Refuses a change that would leave visits outside the hours. */
export const inUse = (found: Found): Refusal => ({
  refuse: { ok: false, code: "schedule_in_use", ...found },
});

/** What a change would do, without doing it. */
export const preview = (
  entity: Applied["entity"],
  id: string,
  version: number,
  found: Found,
): Refusal => ({
  refuse: { ok: true, dryRun: true, entity, id, version: String(version), ...found },
});

/** Stops a dry-run preview or a conflicting hours change unless staff chose to keep booked visits. */
export const reviewHoursChange = (
  entity: Applied["entity"],
  id: string,
  version: number,
  command: { readonly dryRun: boolean; readonly keepBooked: boolean },
  found: Found,
): Refusal | null =>
  command.dryRun
    ? preview(entity, id, version, found)
    : found.conflicts.length > 0 && !command.keepBooked
      ? inUse(found)
      : null;

const exceptionFacts = ({ id, officeId, kind, from, until, reason }: Exception): JsonObject => ({
  id,
  locationId: officeId,
  kind,
  startsAt: isoAt(from),
  endsAt: isoAt(until),
  reason,
});

/** A provider as a change leaves them, with only those one-off hours the change is about. */
export const providerFacts = (
  provider: ProviderRecord,
  exceptions: readonly Exception[] = [],
): JsonObject => ({
  provider: {
    name: provider.name,
    credentials: provider.credentials,
    active: provider.active,
    bookable: provider.bookable,
  },
  hours: provider.hours.map(({ officeId, ...row }) => ({ ...row, locationId: officeId })),
  typeIds: [...provider.typeIds],
  exceptions: exceptions.map((exception) => exceptionFacts(exception)),
});

function only(facts: JsonObject, names: readonly string[]): JsonObject {
  const kept = new Set(names);
  return Object.fromEntries(Object.entries(facts).filter(([name]) => kept.has(name)));
}

const listed = (value: Json | undefined, names: readonly string[]): readonly JsonObject[] =>
  (asJsonArray(value) ?? []).map((item) => only(asJsonObject(item) ?? {}, names));

/**
 * What the log says of a change beyond its kind: days, times and switches. Names are looked up
 * when the log is read, and what anybody wrote stays with the record.
 */
export function loggedFacts(facts: JsonObject | null): JsonObject | null {
  if (facts === null) return null;
  const { exceptions, closures, dayHours } = facts;
  return {
    ...only(facts, ["active", "bookingIntervalMinutes"]),
    ...("exceptions" in facts
      ? { exceptions: listed(exceptions, ["id", "startsAt", "endsAt"]) }
      : {}),
    ...("closures" in facts ? { closures: listed(closures, ["id", "closedOn"]) } : {}),
    ...("dayHours" in facts
      ? { dayHours: only(asJsonObject(dayHours) ?? {}, ["scope", "date"]) }
      : {}),
  };
}
