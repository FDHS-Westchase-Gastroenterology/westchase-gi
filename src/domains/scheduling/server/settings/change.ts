import type { z } from "zod";

import type { schedulingFailureSchema } from "@/domains/scheduling/contract/commands";
import type {
  SettingsAdjusted,
  SettingsCommand,
  SettingsCommandOutcome,
  SettingsConflict,
} from "@/domains/scheduling/contract/settings-contracts";
import type { Exception, ProviderRecord } from "@/domains/scheduling/server/model";
import type { Practice } from "@/domains/scheduling/server/practice";
import { asJsonArray, asJsonObject } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import type { CommandState } from "@/platform/medplum/command";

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

export interface Refusal {
  readonly refuse: SettingsCommandOutcome;
}

export type Settled = Applied | Refusal;

type Failure = z.output<typeof schedulingFailureSchema>;

export const refuse = (
  code: Failure["code"],
  details: {
    readonly conflicts?: readonly SettingsConflict[];
    readonly adjusted?: SettingsAdjusted;
  } = {},
): Refusal => ({ refuse: { ok: false, code, ...details } });

export const stale = (version: number): Refusal => ({
  refuse: { ok: false, code: "stale_version", currentVersion: String(version) },
});

/** What a change would do, without doing it. */
export const preview = (
  entity: Applied["entity"],
  id: string,
  version: number,
  found: {
    readonly conflicts: readonly SettingsConflict[];
    readonly adjusted?: SettingsAdjusted;
  },
): Refusal => ({
  refuse: { ok: true, dryRun: true, entity, id, version: String(version), ...found },
});

const iso = (instant: number) => new Date(instant).toISOString();

const exceptionFacts = ({ id, officeId, kind, from, until, reason }: Exception): JsonObject => ({
  id,
  locationId: officeId,
  kind,
  startsAt: iso(from),
  endsAt: iso(until),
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
