import { readPractice as readOrganization } from "@/domains/notifications/server/practice-recipients";
import { readPractice } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { loggedFacts } from "@/domains/scheduling/server/settings/change";
import { loggedVisit } from "@/domains/scheduling/server/visits/command";
import { asJsonArray, asJsonObject, asJsonString } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import type { Transaction } from "@/platform/medplum/transaction";

import type { Crosswalk, CrosswalkType } from "../crosswalk";
import { inSteps, inTimeOrder, toFormerEvent } from "../engine";
import type { Move, Step, Unit } from "../engine";
import { instant } from "../schema";
import type { Row } from "../schema";
import { auditIdsBy } from "./former-audit";
import { serviceFor, toVisit, visitRowSchema } from "./visits";

/* What the log and the Technical record tell: every change to a visit or to the settings, and
   every other row of the former audit log. The patients' own events are written with them. */

type ChangeRow = Row<"scheduling_changes">;
type AuditRow = Row<"audit_log">;
type FormerEvent = ReturnType<typeof toFormerEvent>;

const about = (type: string, id: string | null) => (id === null ? [] : [`${type}/${id}`]);

/** What the event says the change did to the request the visit was booked from. */
function requestFacts(
  change: ChangeRow,
  transitions: ReadonlyMap<string, Row<"request_transitions">>,
  ids: Crosswalk,
): JsonObject | null {
  const id = ids.find("Task", change.request_id);
  const before = asJsonString(change.request_before?.status);
  if (id === null || before === null || change.request_after_version === null) return null;
  const decision = transitions.get(change.request_transition_id ?? "");
  const priorVersion = change.request_before?.version;
  return {
    id,
    command: decision?.command ?? null,
    from: before,
    to: decision?.to_state ?? before,
    ...(typeof priorVersion === "number" ? { prior_version: priorVersion } : {}),
    version: change.request_after_version,
  };
}

const factsOf = (value: Json | undefined): readonly JsonObject[] =>
  (asJsonArray(value) ?? []).map((item) => asJsonObject(item) ?? {});

/** The single days a change added, took off or moved, as they were on one side of it. */
function daysOf(
  side: JsonObject | null,
  other: JsonObject | null,
  name: "closures" | "exceptions",
): readonly JsonObject[] {
  const unchanged = new Set(factsOf(other?.[name]).map((item) => JSON.stringify(item)));
  return factsOf(side?.[name])
    .filter((item) => !unchanged.has(JSON.stringify(item)))
    .map((item) =>
      name === "closures"
        ? item
        : { ...item, startsAt: instant.parse(item.startsAt), endsAt: instant.parse(item.endsAt) },
    );
}

/** One side of a change to the settings, in the words the log reads. */
function settingsFacts(
  { entity }: ChangeRow,
  side: JsonObject | null,
  other: JsonObject | null,
): JsonObject | null {
  if (side === null) return null;
  switch (entity) {
    case "practice":
      return loggedFacts({ bookingIntervalMinutes: side.booking_interval_minutes ?? null });
    case "location":
      return loggedFacts({
        active: side.active ?? null,
        closures: daysOf(side, other, "closures"),
      });
    case "provider":
      return loggedFacts({
        exceptions: daysOf(side, other, "exceptions"),
        ...("dayHours" in side ? { dayHours: side.dayHours ?? null } : {}),
      });
    case "appointment":
    case "appointment_type":
    default:
      return loggedFacts({ active: side.active ?? null });
  }
}

/** What telling an event takes besides the row itself. */
interface Telling extends Move {
  readonly practice: Practice;
  readonly organizationId: string;
  readonly transitions: ReadonlyMap<string, Row<"request_transitions">>;
  readonly changes: ReadonlyMap<string, ChangeRow>;
  /** The patient each linked request belongs to. */
  readonly patientsOf: ReadonlyMap<string, string>;
}

/** The command a change took back. */
const undoneBy = (change: ChangeRow, { changes }: Telling): string | null =>
  changes.get(change.compensates_change_id ?? "")?.command ?? null;

function visitEvent(formerId: string, change: ChangeRow, telling: Telling): FormerEvent {
  const { ids, people, practice, transitions } = telling;
  const sideOf = (record: JsonObject | null, version: number) =>
    record === null ? null : toVisit(visitRowSchema.parse(record), version, ids);
  const before = sideOf(change.before_record, change.version - 1);
  const after = sideOf(change.after_record, change.version);
  const sides = [after, before].flatMap((side) => side ?? []);
  const undone = undoneBy(change, telling);
  const request = requestFacts(change, transitions, ids);
  return toFormerEvent(formerId, {
    actor: people.actor(change.actor_id, change.actor_email),
    audit: {
      action: `appointment.${change.command}`,
      ...(undone === null ? {} : { undid: `appointment.${undone}` }),
      effect: before === null ? "C" : "U",
      about: [
        ...new Set([
          `Appointment/${ids.get("Appointment", change.entity_id)}`,
          ...about("Task", after?.requestId ?? null),
          ...sides.map(({ providerId }) => `Practitioner/${providerId}`),
          ...sides.map(({ officeId }) => `Location/${officeId}`),
          ...sides.map((side) => `HealthcareService/${serviceFor(practice, side)}`),
        ]),
      ],
      details: {
        entity: "appointment",
        version: change.version,
        before: before === null ? null : loggedVisit(before),
        after: after === null ? null : loggedVisit(after),
        compensates_change_id: change.compensates_change_id,
        ...(request === null ? {} : { request }),
      },
      patientId: after?.patientId ?? null,
    },
    at: change.occurred_at,
  });
}

/** The records a change to the settings is about. */
function settingsAbout(
  { entity, entity_id: id }: ChangeRow,
  { ids, practice }: Telling,
): readonly string[] {
  switch (entity) {
    case "practice":
      return [`Basic/${practice.configuration.id}`];
    case "location":
      return about("Location", ids.get("Location", id));
    case "provider":
      return about("Practitioner", ids.get("Practitioner", id));
    case "appointment":
    case "appointment_type":
    default: {
      const services = practice.types.find((type) => type.id === id)?.services.values() ?? [];
      return [...services].map((service) => `HealthcareService/${service.id}`);
    }
  }
}

function settingsEvent(formerId: string, change: ChangeRow, telling: Telling): FormerEvent {
  const { before_record: before, after_record: after, entity } = change;
  const undone = undoneBy(change, telling);
  return toFormerEvent(formerId, {
    actor: telling.people.actor(change.actor_id, change.actor_email),
    audit: {
      action: `scheduling.${change.command}`,
      ...(undone === null ? {} : { undid: `scheduling.${undone}` }),
      effect: before === null ? "C" : "U",
      about: settingsAbout(change, telling),
      details: {
        entity,
        version: change.version,
        before: settingsFacts(change, before, after),
        after: settingsFacts(change, after, before),
        ...(undone === null ? {} : { compensates_change_id: change.compensates_change_id }),
        ...(entity === "appointment_type" ? { type_id: change.entity_id } : {}),
      },
    },
    at: change.occurred_at,
  });
}

/* The rest of the audit log. */

/** The facts of an audit row that name a record, and the type of the record. */
const NAMED: ReadonlyMap<string, readonly CrosswalkType[]> = new Map([
  ["amends_id", ["DocumentReference"]],
  ["appointment_id", ["Appointment"]],
  ["entry_id", ["ChargeItem", "Basic"]],
  ["request_id", ["Task"]],
  ["request_ids", ["Task"]],
]);

/** The id a record has now. One that was disposed of keeps the name it had. */
const renamed = (value: Json, types: readonly CrosswalkType[], ids: Crosswalk): Json => {
  if (Array.isArray(value)) return value.map((item: Json) => renamed(item, types, ids));
  if (typeof value !== "string") return value;
  return types.map((type) => ids.find(type, value)).find((id) => id !== null) ?? value;
};

const detailsOf = (detail: JsonObject, ids: Crosswalk): JsonObject =>
  Object.fromEntries(
    Object.entries(detail).map(([name, value]) => [
      name,
      renamed(value, NAMED.get(name) ?? [], ids),
    ]),
  );

/** What an audit row was about. */
interface Subject {
  readonly about: readonly string[];
  readonly patientId?: string | null;
  readonly details?: JsonObject;
}

function subjectOf(row: AuditRow, telling: Telling): Subject {
  const { ids, people, source, organizationId, patientsOf } = telling;
  const { entity_id: id } = row;
  switch (row.entity) {
    case "requests":
      return {
        about: about("Task", ids.find("Task", id)),
        patientId: ids.find("Patient", patientsOf.get(id ?? "") ?? null),
      };
    case "appointments":
      return { about: about("Appointment", ids.find("Appointment", id)) };
    case "patients":
      return {
        about: about("Patient", ids.find("Patient", id)),
        patientId: ids.find("Patient", id),
      };
    case "patient_billing": {
      const entry = asJsonString(row.detail.entry_id);
      return {
        about: [
          ...about("ChargeItem", ids.find("ChargeItem", entry)),
          ...about("Basic", ids.find("Basic", entry)),
        ],
        patientId: ids.find("Patient", id),
      };
    }
    case "patient_clinical_records": {
      const record = source.rows("patient_clinical_records").find((one) => one.id === id);
      return {
        about: about("DocumentReference", ids.find("DocumentReference", id)),
        patientId: ids.find("Patient", record?.patient_id ?? null),
      };
    }
    case "clinical_signers":
    case "staff":
    case "staff_profiles":
      return { about: about("Practitioner", people.idOf(id)) };
    case "notification_recipients":
      return {
        about: [`Organization/${organizationId}`],
        ...(id === null ? {} : { details: { recipient_id: id } }),
      };
    default:
      return { about: [] };
  }
}

function effectOf(action: string): "C" | "D" | "E" | "U" {
  if (action.endsWith(".create") || action.endsWith(".add") || action.endsWith(".invite")) {
    return "C";
  }
  if (action.endsWith("_delete") || action.endsWith(".remove")) return "D";
  return action === "auth.sign_in" || action.startsWith("requests.") ? "E" : "U";
}

/** How a change made outside the portal ended was a row of its own, about the row it began with. */
const isOutcome = ({ entity }: AuditRow) => entity === "audit_log";

function auditEvent(row: AuditRow, outcomes: readonly AuditRow[], telling: Telling): FormerEvent {
  const subject = subjectOf(row, telling);
  const isGone = subject.about.length === 0 && row.entity_id !== null;
  const ended = outcomes.at(-1)?.detail.outcome;
  return toFormerEvent(row.id, {
    actor: telling.people.actor(null, row.actor_email),
    audit: {
      action: row.action,
      effect: effectOf(row.action),
      about: subject.about,
      patientId: subject.patientId ?? null,
      details: {
        ...detailsOf(row.detail, telling.ids),
        ...subject.details,
        ...(ended === undefined ? {} : { outcome: ended }),
        ...(isGone ? { former_entity: row.entity, former_id: row.entity_id } : {}),
      },
    },
    at: row.at,
  });
}

const outcomeEvent = (row: AuditRow, begun: string, { people }: Telling): FormerEvent =>
  toFormerEvent(row.id, {
    actor: people.actor(null, row.actor_email),
    audit: { action: row.action, effect: "U", about: [begun], details: row.detail },
    at: row.at,
  });

/** One thing that happened, with everything that has to be written together with it. */
interface Told {
  readonly at: string;
  readonly id: string;
  readonly write: (tx: Transaction) => void;
}

export const events: Unit = {
  name: "events",
  steps: async (move) => {
    const { source, reader } = move;
    const audit = source.rows("audit_log");
    const telling: Telling = {
      ...move,
      practice: await readPractice(reader),
      organizationId: (await readOrganization(reader)).id,
      transitions: new Map(source.rows("request_transitions").map((row) => [row.id, row])),
      changes: new Map(source.rows("scheduling_changes").map((row) => [row.id, row])),
      patientsOf: new Map(
        source.rows("patient_request_links").map((row) => [row.request_id, row.patient_id]),
      ),
    };

    const visitRows = auditIdsBy(audit, "appointments");
    const settingsRows = auditIdsBy(audit, "scheduling");
    const patientRows = auditIdsBy(audit, "patients");
    const told = new Set(
      source
        .rows("patient_revisions")
        .flatMap((row) => patientRows(row.patient_id, row.version) ?? []),
    );
    const changed = source.rows("scheduling_changes").map((change): Told => {
      const isVisit = change.entity === "appointment";
      const find = isVisit ? visitRows : settingsRows;
      const auditId = find(change.entity_id, change.version);
      if (auditId !== null) told.add(auditId);
      const id = auditId ?? change.id;
      return {
        at: change.occurred_at,
        id,
        write: (tx) => {
          tx.create((isVisit ? visitEvent : settingsEvent)(id, change, telling));
        },
      };
    });
    const rest = audit.filter(({ id }) => !told.has(id));
    const known = new Set(rest.map(({ id }) => id));
    const outcomes = Map.groupBy(
      rest
        .filter((row) => isOutcome(row) && known.has(row.entity_id ?? ""))
        .toSorted((a, b) => a.at.localeCompare(b.at)),
      (row) => row.entity_id ?? "",
    );
    const others = rest
      .filter((row) => !isOutcome(row) || !known.has(row.entity_id ?? ""))
      .map((row): Told => {
        const own = outcomes.get(row.id) ?? [];
        return {
          at: row.at,
          id: row.id,
          write: (tx) => {
            const begun = tx.create(auditEvent(row, own, telling));
            for (const outcome of own) tx.create(outcomeEvent(outcome, begun, telling));
          },
        };
      });

    const all = [...changed, ...others].toSorted(
      inTimeOrder(
        ({ at }) => at,
        ({ id }) => id,
      ),
    );
    return inSteps(all, 100).map((batch): Step => (tx) => {
      for (const { write } of batch) write(tx);
    });
  },
};
