import "server-only";

import type { ActivityRow } from "@/domains/activity/contract/activity-contracts";
import { recipientsOf } from "@/domains/notifications/server/practice-recipients";
import { fromPatient } from "@/domains/patients/server/patient-record";
import type { StoredPatient } from "@/domains/patients/server/patient-record";
import { readRequesters } from "@/domains/requests/server/request-intake";
import { fromTask } from "@/domains/requests/server/request-task";
import type { Practice } from "@/domains/scheduling/server/practice";
import { authorEmail } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import { asJsonArray, asJsonBoolean, asJsonObject, asJsonString } from "@/platform/json";
import type { JsonObject } from "@/platform/json";
import { stringIn } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";

import { idAmong, subjectOf } from "./business-event";
import type { BusinessEvent } from "./business-event";
import { appointmentActionOf, categoryOf } from "./listed-actions";

/* The log's rows. An event holds ids, times and codes; the names in a row, and what a patient's
   details were before and after, are read from the records themselves when the log is shown. */

/** Who and what is known by name wherever the log looks. */
export interface Names {
  readonly practice: Practice;
  readonly staff: StaffDirectory;
  /** The addresses that hear about new requests; none for a reader who may not see them. */
  readonly recipients: ReturnType<typeof recipientsOf>;
}

interface Request {
  readonly name: string;
  readonly patientId: string | null;
}

/** What the rows of one page name beyond the practice itself. */
interface People {
  readonly requests: ReadonlyMap<string, Request>;
  readonly patients: ReadonlyMap<string, string>;
}

const patientOf = (event: BusinessEvent) => event.patientId ?? idAmong(event, "Patient");

const present = (values: readonly (string | null | undefined)[]): string[] => [
  ...new Set(values.filter((value) => value !== null && value !== undefined)),
];

async function readPeople(reader: FhirReader, events: readonly BusinessEvent[]): Promise<People> {
  const tasks = await reader.many("Task", present(events.map((event) => idAmong(event, "Task"))));
  const requests = tasks.map((task) => fromTask(task));
  const [requesters, patients] = await Promise.all([
    readRequesters(reader, requests),
    reader.many(
      "Patient",
      present([
        ...events.map((event) => patientOf(event)),
        ...requests.map(({ patientId }) => patientId),
      ]),
    ),
  ]);
  return {
    requests: new Map(
      requests.map(({ id, patientId }) => [
        id,
        { name: requesters.get(id)?.name ?? "", patientId },
      ]),
    ),
    patients: new Map(patients.map((patient) => [patient.id, fromPatient(patient).name])),
  };
}

const NOBODY = {
  appointmentAction: null,
  appointmentId: null,
  providerId: null,
  providerName: null,
  priorProviderId: null,
  priorProviderName: null,
  locationId: null,
  locationName: null,
  appointmentTypeId: null,
  appointmentTypeName: null,
  appointmentStart: null,
  priorAppointmentStart: null,
  subjectStaffName: null,
  recipientEmail: null,
  detail: null,
  before: null,
  after: null,
} as const satisfies Partial<ActivityRow>;

type Shared = Omit<ActivityRow, "action" | "source" | keyof typeof NOBODY>;

const text = (facts: JsonObject | null, name: string) => asJsonString(facts?.[name]);

const nameOf = (
  items: readonly { readonly id: string; readonly name: string }[],
  id: string | null,
): string | null => (id === null ? null : (items.find((item) => item.id === id)?.name ?? null));

function appointmentRow(event: BusinessEvent, shared: Shared, { practice }: Names): ActivityRow {
  const before = asJsonObject(event.details.before);
  const after = asJsonObject(event.details.after);
  const now = after ?? before;
  const providerId = text(now, "provider_id");
  const priorProviderId = text(before, "provider_id");
  const locationId = text(now, "location_id");
  const appointmentTypeId = text(now, "type_id");
  const moved = priorProviderId !== null && priorProviderId !== providerId;
  const start = text(now, "starts_at");
  const priorStart = text(before, "starts_at");
  return {
    ...NOBODY,
    ...shared,
    source: "scheduling",
    action: event.action.slice("appointment.".length),
    appointmentAction: appointmentActionOf(event.undid ?? event.action),
    appointmentId: idAmong(event, "Appointment"),
    providerId,
    providerName: nameOf(practice.providers, providerId),
    priorProviderId: moved ? priorProviderId : null,
    priorProviderName: moved ? nameOf(practice.providers, priorProviderId) : null,
    locationId,
    locationName: nameOf(practice.offices, locationId),
    appointmentTypeId,
    appointmentTypeName: nameOf(practice.types, appointmentTypeId),
    appointmentStart: start,
    priorAppointmentStart: priorStart === start ? null : priorStart,
    before,
    after,
  };
}

/** A change to the settings, and one row more for each provider whose hours an office moved. */
function scheduleRows(
  event: BusinessEvent,
  shared: Shared,
  { practice }: Names,
): readonly ActivityRow[] {
  const { entity, entityId } = shared;
  const { before = null, after = null } = event.details;
  const row = {
    ...NOBODY,
    ...shared,
    source: "scheduling" as const,
    action: event.action.slice("scheduling.".length),
  };
  const forProvider = (providerId: string | null) => ({
    providerId,
    providerName: nameOf(practice.providers, providerId),
  });
  const moved = (asJsonArray(event.details.moved) ?? []).flatMap((id) => asJsonString(id) ?? []);
  return [
    {
      ...row,
      ...(entity === "provider" ? forProvider(entityId) : {}),
      ...(entity === "location"
        ? { locationId: entityId, locationName: nameOf(practice.offices, entityId) }
        : {}),
      ...(entity === "appointment_type"
        ? {
            appointmentTypeId: entityId,
            appointmentTypeName: nameOf(practice.types, entityId),
          }
        : {}),
      before,
      after,
    },
    ...moved.map((id) => ({
      ...row,
      ...forProvider(id),
      id: `${event.id}:${id}`,
      entity: "provider",
      entityId: id,
    })),
  ];
}

function patientRow(event: BusinessEvent, shared: Shared): ActivityRow {
  const archived = asJsonBoolean(event.details.archived);
  const stamp = (isArchived: boolean) => ({ archived_at: isArchived ? shared.occurredAt : null });
  return {
    ...NOBODY,
    ...shared,
    source: "patient",
    action: event.action.slice("patient.".length),
    ...(archived === null ? {} : { before: stamp(!archived), after: stamp(archived) }),
  };
}

function auditRow(event: BusinessEvent, shared: Shared, { staff, recipients }: Names): ActivityRow {
  const { entity, entityId } = shared;
  const email = entity === "staff" && entityId !== null ? staff.emails.get(entityId) : undefined;
  return {
    ...NOBODY,
    ...shared,
    source: "audit",
    action: event.action,
    subjectStaffName: email === undefined ? null : (staff.names.get(email) ?? null),
    recipientEmail:
      entity === "recipient" ? (recipients.find(({ id }) => id === entityId)?.email ?? null) : null,
    detail: event.details,
  };
}

function rowsOf(event: BusinessEvent, names: Names, people: People): readonly ActivityRow[] {
  const category = categoryOf(event.action);
  if (category === null) return [];
  const { actor } = event;
  const { entity, id: entityId } = subjectOf(event);
  const requestId = idAmong(event, "Task");
  const request = requestId === null ? undefined : people.requests.get(requestId);
  const patientId = patientOf(event) ?? request?.patientId ?? null;
  const email = "service" in actor ? actor.service : authorEmail(names.staff, actor);
  const isUndo =
    event.undid !== null ||
    event.action.endsWith(".undo") ||
    event.details.command === "undo_latest_transition";
  const shared: Shared = {
    id: event.id,
    occurredAt: event.occurredAt,
    category,
    via: isUndo ? "undo" : "service" in actor ? "system" : null,
    actorEmail: email,
    actorName: names.staff.names.get(email) ?? null,
    patientId,
    patientName: patientId === null ? null : (people.patients.get(patientId) ?? null),
    requestId,
    requestName: request?.name ?? null,
    entity,
    entityId,
  };
  if (category === "appointments") return [appointmentRow(event, shared, names)];
  if (category === "schedule") return scheduleRows(event, shared, names);
  if (event.action.startsWith("patient.")) return [patientRow(event, shared)];
  return [auditRow(event, shared, names)];
}

/** The rows each of these events makes, in the same order. */
export async function toRows(
  reader: FhirReader,
  events: readonly BusinessEvent[],
  names: Names,
): Promise<readonly { readonly event: BusinessEvent; readonly rows: readonly ActivityRow[] }[]> {
  const people = await readPeople(reader, events);
  return events.map((event) => ({ event, rows: rowsOf(event, names, people) }));
}

const fieldsOf = ({ name, dateOfBirth, phone, email }: StoredPatient): JsonObject => ({
  name,
  date_of_birth: dateOfBirth,
  phone,
  email,
});

const changeOf = (patientId: string, changeId: string) => `${patientId} ${changeId}`;

/**
 * What each correction of a patient's details changed, by its event. The details are only in the
 * patient's own history, where the version a command saved carries the command's mark.
 */
export async function readPatientChanges(
  reader: FhirReader,
  events: readonly BusinessEvent[],
): Promise<ReadonlyMap<string, Pick<ActivityRow, "after" | "before">>> {
  const updates = events.filter(({ action }) => action === "patient.update");
  const histories = await Promise.all(
    present(updates.map((event) => patientOf(event))).map(async (id) =>
      reader.history("Patient", id),
    ),
  );
  const changes = new Map(
    histories.flatMap((versions) =>
      versions.flatMap((version, place) => {
        const changeId = stringIn(version, "change");
        const before = versions.at(place + 1);
        if (changeId === null || before === undefined) return [];
        const sides = {
          before: fieldsOf(fromPatient(before)),
          after: fieldsOf(fromPatient(version)),
        };
        // One step of an import can carry changes to several patients under one change id.
        return [[changeOf(version.id, changeId), sides] as const];
      }),
    ),
  );
  return new Map(
    updates.flatMap((event) => {
      const patientId = patientOf(event);
      if (event.changeId === null || patientId === null) return [];
      const sides = changes.get(changeOf(patientId, event.changeId));
      return sides === undefined ? [] : [[event.id, sides] as const];
    }),
  );
}
