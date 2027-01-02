import "server-only";

import type {
  ActivityCategory,
  ActivityIcon,
  ActivityRow,
  AppointmentAction,
} from "@/domains/activity/contract/activity-contracts";
import type { recipientsOf } from "@/domains/notifications/server/practice-recipients";
import { fromPatient } from "@/domains/patients/server/patient-record";
import type { StoredPatient } from "@/domains/patients/server/patient-record";
import {
  followUpShortLabel,
  OUTCOME_HISTORY_LABELS,
  stateLabel,
  STATUS_LABELS,
} from "@/domains/requests/contract/format";
import { requestCount } from "@/domains/requests/contract/home-line";
import {
  formatStatusList,
  parsePrintStatusSelection,
} from "@/domains/requests/contract/print-selection";
import { normalizeRequestState, parseRequestStatus } from "@/domains/requests/contract/workflow";
import { readRequesters } from "@/domains/requests/server/request-intake";
import { fromTask } from "@/domains/requests/server/request-task";
import { clockMarks } from "@/domains/scheduling/hours";
import type { Practice } from "@/domains/scheduling/server/practice";
import { TOUR_LABELS } from "@/domains/staff/contract/tours";
import { authorEmail } from "@/domains/staff/server/staff-directory";
import type { StaffDirectory } from "@/domains/staff/server/staff-directory";
import {
  asJsonArray,
  asJsonBoolean,
  asJsonNumber,
  asJsonObject,
  asJsonString,
} from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { stringIn } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";
import { parseStaffTour } from "@/platform/session/tours";
import {
  appointmentAt,
  calendarFormat,
  cardDay,
  noon,
  practiceDate,
  practiceMinute,
  practiceTime,
  shortDate,
} from "@/platform/time/week-calendar";

import { idAmong, subjectOf } from "./business-event";
import type { BusinessEvent } from "./business-event";
import { appointmentActionOf, categoryOf, wordsFor } from "./listed-actions";

/* Formats FHIR AuditEvents directly into UI-ready ActivityRow entries on the server: one pass
   from resolved names + event details to sentence, bold names, icon, before/after diff, and links. */

export interface Names {
  readonly practice: Practice;
  readonly staff: StaffDirectory;
  readonly recipients: ReturnType<typeof recipientsOf>;
}

export interface PreparedRow {
  readonly row: ActivityRow;
  readonly providerIds: readonly string[];
  readonly searchText: string;
}

interface People {
  readonly requests: ReadonlyMap<
    string,
    { readonly name: string; readonly patientId: string | null }
  >;
  readonly patients: ReadonlyMap<string, string>;
}

const patientOf = (event: BusinessEvent) => event.patientId ?? idAmong(event, "Patient");
const present = (values: readonly (string | null | undefined)[]): string[] => [
  ...new Set(values.filter((value) => value !== null && value !== undefined)),
];
const nonEmpty = (values: readonly (string | null | undefined)[]): string[] =>
  values.filter((value): value is string => value !== null && value !== undefined && value !== "");
const objectOf = (value: Json | null | undefined): JsonObject =>
  value === null || value === undefined ? {} : (asJsonObject(value) ?? {});
const text = (facts: JsonObject | null, name: string) => asJsonString(facts?.[name]);
const nameOf = (
  items: readonly { readonly id: string; readonly name: string }[],
  id: string | null,
): string | null => (id === null ? null : (items.find((item) => item.id === id)?.name ?? null));
const isCalendarDate = (date: string) => !Number.isNaN(noon(date).getTime());
const calendarDayLabel = (date: string) => (isCalendarDate(date) ? shortDate(date) : date);
const weekdayName = calendarFormat({ weekday: "long" });
const weekdayOf = (date: string) => (isCalendarDate(date) ? weekdayName(date) : "weekday");
const possessive = (name: string) => `${name}'s`;
const recordName = (record: JsonObject) =>
  asJsonString(objectOf(record.provider).name) ?? asJsonString(record.name);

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

/* ---- Formatting helpers ---- */

const lookup = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

const APPOINTMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
  scheduled: "Scheduled",
  checked_in: "Checked in",
  completed: "Completed",
  no_show: "No-show",
  cancelled: "Cancelled",
};

function appointmentState(record: JsonObject, provider: string | null): string {
  const startsAt = asJsonString(record.starts_at);
  if (startsAt === null) return "No appointment";
  const status = asJsonString(record.status) ?? "scheduled";
  const withWhom = provider === null ? "" : ` with ${provider}`;
  const state =
    status === "scheduled" ? "" : ` · ${lookup(APPOINTMENT_STATUS_LABELS, status) ?? status}`;
  return `${appointmentAt(startsAt)}${withWhom}${state}`;
}

function appointmentSentence(
  action: AppointmentAction,
  via: ActivityRow["via"],
  patient: string,
  start: string | null,
  providerName: string | null,
): string {
  const slot = start === null ? null : appointmentAt(start);
  const when = slot === null ? "" : ` for ${slot}`;
  const withWhom = providerName === null ? "" : ` with ${providerName}`;
  const visit = slot === null ? "" : `${slot} `;
  const phrases: Record<AppointmentAction, string> =
    via === "undo"
      ? {
          booked: `undid booking ${patient}${when}`,
          moved: `undid moving ${patient}${slot === null ? "" : ` — back to ${slot}`}${withWhom}`,
          cancelled: `undid cancelling ${possessive(patient)} ${visit}appointment`,
          checked_in: `undid checking in ${patient}${when}`,
          no_show: `undid marking ${patient} a no-show${when}`,
          completed: `undid completing ${possessive(patient)} ${visit}visit`,
        }
      : {
          booked: `booked ${patient}${when}${withWhom}`,
          moved: `moved ${patient}${slot === null ? "" : ` to ${slot}`}${withWhom}`,
          cancelled: `cancelled ${possessive(patient)} ${visit}appointment${withWhom}`,
          checked_in: `checked in ${patient}${when}${withWhom}`,
          no_show: `marked ${patient} a no-show${when}${withWhom}`,
          completed: `completed ${possessive(patient)} ${visit}visit${withWhom}`,
        };
  return phrases[action];
}

function spanLabel(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  if (practiceMinute(start) === 0 && practiceMinute(end) === 0) {
    const first = cardDay(start);
    const final = cardDay(new Date(end.getTime() - 12 * 3_600_000));
    return first === final ? first : `${first} – ${final}`;
  }
  return cardDay(start) === cardDay(end)
    ? `${cardDay(start)}, ${practiceTime(start)} – ${practiceTime(end)}`
    : `${appointmentAt(startsAt)} – ${appointmentAt(endsAt)}`;
}

function diffItems(
  before: JsonObject,
  after: JsonObject,
  list: string,
  added: boolean,
): JsonObject[] {
  const [from, to] = added ? [before, after] : [after, before];
  const key = (item: Json) => asJsonString(objectOf(item).id) ?? JSON.stringify(item);
  const had = new Set((asJsonArray(from[list]) ?? []).map(key));
  return (asJsonArray(to[list]) ?? []).flatMap((item) =>
    had.has(key(item)) ? [] : [objectOf(item)],
  );
}

interface ScheduleFacts {
  readonly action: string;
  readonly entity: string;
  readonly hasBefore: boolean;
  readonly before: JsonObject;
  readonly after: JsonObject;
  readonly provider: string;
  readonly location: string;
  readonly theType: string;
}

const timeOffSentence = ({ action, before, after, provider }: ScheduleFacts) => {
  const adding = action === "add_time_off";
  const span = diffItems(before, after, "exceptions", adding).at(0);
  const label =
    span === undefined
      ? ""
      : spanLabel(asJsonString(span.startsAt) ?? "", asJsonString(span.endsAt) ?? "");
  return `${adding ? "added" : "removed"} time off for ${provider}${label === "" ? "" : `, ${label}`}`;
};

const closureSentence = ({ action, before, after, location }: ScheduleFacts) => {
  const adding = action === "add_location_closure";
  const days = diffItems(before, after, "closures", adding)
    .flatMap((closure) => asJsonString(closure.closedOn) ?? [])
    .toSorted();
  const [first, last] = [days.at(0), days.at(-1)];
  const on =
    first === undefined || last === undefined
      ? ""
      : first === last
        ? ` on ${calendarDayLabel(first)}`
        : ` from ${calendarDayLabel(first)} to ${calendarDayLabel(last)}`;
  return `${adding ? "closed" : "reopened"} ${location}${on}`;
};

const locationSaveSentence = ({ entity, provider, location }: ScheduleFacts) =>
  entity === "provider"
    ? `moved ${possessive(provider)} hours to match new office hours`
    : `updated ${possessive(location)} details and hours`;

const SCHEDULE_PHRASES: Readonly<Record<string, (facts: ScheduleFacts) => string>> = {
  add_provider: ({ provider }) => `added ${provider} to the schedule`,
  set_provider_profile: ({ provider }) => `updated ${possessive(provider)} profile`,
  retire_provider: ({ provider }) => `retired ${provider}`,
  restore_provider: ({ provider }) => `restored ${provider} to the schedule`,
  set_provider_weekly_hours: ({ provider }) => `changed ${possessive(provider)} weekly hours`,
  save_provider: ({ provider }) => `updated ${possessive(provider)} hours and time off`,
  add_time_off: timeOffSentence,
  remove_time_off: timeOffSentence,
  set_provider_types: ({ provider }) => `changed which appointment types ${provider} sees`,
  save_appointment_type: ({ hasBefore, theType }) =>
    `${hasBefore ? "changed" : "added"} ${theType}`,
  reorder_appointment_types: ({ theType }) => `moved ${theType} in the booking order`,
  set_appointment_type_active: ({ after, theType }) =>
    `turned ${asJsonBoolean(after.active) === false ? "off" : "on"} ${theType}`,
  delete_appointment_type: ({ theType }) => `deleted ${theType}`,
  save_location: locationSaveSentence,
  save_location_details: locationSaveSentence,
  retire_location: ({ entity, provider, location }) =>
    entity === "provider"
      ? `ended ${possessive(provider)} hours at a retired office`
      : `retired ${location}`,
  restore_location: ({ location }) => `restored ${location}`,
  add_location_closure: closureSentence,
  remove_location_closure: closureSentence,
  set_provider_day_hours: ({ after, provider }) => {
    const dayHours = objectOf(after.dayHours);
    const date = asJsonString(dayHours.date);
    if (date === null) return `changed ${possessive(provider)} hours`;
    return asJsonString(dayHours.scope) === "weekday_from"
      ? `changed ${possessive(provider)} ${weekdayOf(date)} hours from ${calendarDayLabel(date)}`
      : `changed ${possessive(provider)} hours for ${calendarDayLabel(date)}`;
  },
  set_booking_interval: ({ after }) => {
    const minutes = asJsonNumber(after.bookingIntervalMinutes);
    return minutes === null
      ? "changed when openings start"
      : `set openings to start ${clockMarks(minutes)}`;
  },
  undo: ({ provider }) => `undid a change to ${possessive(provider)} hours`,
};

/* ---- Audited non-scheduling sentences ---- */

interface AuditFacts {
  readonly detail: JsonObject;
  readonly recipient: string;
  readonly colleague: string;
  readonly isOwn: boolean;
  readonly now: Date;
}

const isCallOutcomeId = (value: string): value is keyof typeof OUTCOME_HISTORY_LABELS =>
  Object.hasOwn(OUTCOME_HISTORY_LABELS, value);
const tourName = (detail: JsonObject): string | null => {
  const tour = parseStaffTour(asJsonString(detail.tour) ?? "");
  return tour === null ? null : TOUR_LABELS[tour].toLowerCase();
};
const maintainer = (detail: JsonObject) => asJsonString(detail.target_login) ?? "a maintainer";

const CALL_OUTCOMES: Readonly<Record<string, (followUp: string) => string>> = {
  reached_follow_up: (f) => `reached the patient on a request${f}`,
  voicemail: (f) => `left a voicemail on a request${f}`,
  no_answer: (f) => `got no answer on a request${f}`,
  wont_schedule: () => "closed a request — patient won't schedule",
  not_actionable: () => "closed a request — duplicate or not actionable",
  scheduled_transferred: () => "finished a request — appointment was booked",
};

const WORKFLOW_COMMANDS: Readonly<Record<string, string>> = {
  record_contact_attempt: "recorded a contact attempt on a request",
  confirm_booking_handoff: "marked a request Scheduled",
  record_contact_and_close: "recorded a contact attempt and closed a request",
  close_request: "closed a request",
  reopen_request: "reopened a request",
  set_call_again: "corrected the call-again time on a request",
  classify_legacy_closure: "classified a closed request",
};

const AUDIT_PHRASES: Readonly<Record<string, (facts: AuditFacts) => string | null>> = {
  "auth.sign_in": () => "signed in",
  "request.create": () => "added an appointment request",
  "request.status_change": ({ detail }) => {
    const to = asJsonString(detail.to) ?? "";
    if (to === "closed" && detail.legacy_unclassified_close === true) {
      return "closed a request without an outcome";
    }
    const status = parseRequestStatus(to);
    return `marked a request ${status === null ? to : STATUS_LABELS[status]}`;
  },
  "request.close": ({ detail }) =>
    `closed a request — ${detail.disposition === "converted" ? "appointment booked" : "no appointment booked"}`,
  "request.call_outcome": ({ detail, now }) => {
    const outcome = asJsonString(detail.outcome) ?? "";
    const followUpAt = asJsonString(detail.follow_up_at);
    const followUp =
      followUpAt !== null && followUpAt !== ""
        ? ` — call again ${followUpShortLabel(followUpAt, now)}`
        : "";
    return (
      lookup(CALL_OUTCOMES, outcome)?.(followUp) ??
      `recorded an outcome on a request${isCallOutcomeId(outcome) ? ` — ${OUTCOME_HISTORY_LABELS[outcome]}` : ""}`
    );
  },
  "request.note": () => "added a note to a request",
  "request.authorized_delete": () => "deleted a request early (authorized)",
  "request.retention_delete": () => "a request was removed by the retention policy",
  "request.retention_hold": ({ detail }) =>
    `${asJsonBoolean(detail.held) === false ? "released" : "placed"} a legal hold on a request`,
  "request.workflow_command": ({ detail }) => {
    const command = asJsonString(detail.command) ?? "";
    if (command === "undo_latest_transition") {
      const restored = normalizeRequestState(asJsonString(detail.to) ?? "");
      return restored === null
        ? "undid the last change on a request"
        : `undid the last change on a request — back to ${stateLabel(restored)}`;
    }
    return lookup(WORKFLOW_COMMANDS, command) ?? null;
  },
  "requests.export": ({ detail }) => {
    const count = asJsonNumber(detail.row_count);
    return `exported the request list${count === null ? "" : ` (${requestCount(count)})`}`;
  },
  "requests.print_new": ({ detail }) => {
    const count = asJsonNumber(detail.row_count);
    const filter = asJsonString(detail.status_filter);
    if (filter === null && Array.isArray(detail.request_ids)) {
      return `prepared a print packet of ${requestCount(count ?? detail.request_ids.length)}`;
    }
    const countText = count === null ? "" : ` (${requestCount(count)})`;
    const selection = parsePrintStatusSelection(filter ?? undefined);
    if (
      selection === "default" ||
      (Array.isArray(selection) && selection.length === 1 && selection[0] === "new")
    ) {
      return `prepared the New-request print packet${countText}`;
    }
    if (Array.isArray(selection)) {
      return `prepared a print packet of ${formatStatusList(selection, STATUS_LABELS)}${countText}`;
    }
    return `prepared a request print packet${countText}`;
  },
  "recipients.add": ({ recipient }) => `added ${recipient} to notification emails`,
  "recipients.remove": ({ recipient }) => `removed ${recipient} from notification emails`,
  "recipients.toggle": ({ detail, recipient }) =>
    `${asJsonBoolean(detail.to) === true ? "resumed" : "paused"} notification emails for ${recipient}`,
  "recipients.label_update": ({ recipient }) => `renamed ${recipient} on the notification list`,
  "staff.invite": ({ colleague }) => `invited ${colleague} to the portal`,
  "staff.onboard": () => "completed portal setup",
  "staff.deactivate": ({ colleague }) => `deactivated ${colleague}'s portal access`,
  "staff.role": ({ colleague }) => `changed ${colleague}'s role`,
  "staff.password_reset": ({ colleague, isOwn }) =>
    isOwn ? "chose a new password" : `sent ${colleague} a password reset link`,
  "staff.sign_in_reset": ({ colleague }) => `reset ${colleague}'s password and authenticator`,
  "staff.setup_link": ({ colleague }) => `opened a setup link to hand to ${colleague}`,
  "staff.tour_dismiss": ({ detail }) => {
    const tour = tourName(detail);
    return tour === null ? "dismissed the portal tour nudge" : `skipped the ${tour}`;
  },
  "staff.tour_restart": ({ detail }) => {
    const tour = tourName(detail);
    return tour === null ? "restarted the portal tour" : `started the ${tour}`;
  },
  "staff.tour_complete": ({ detail }) => `finished the ${tourName(detail) ?? "portal tour"}`,
  "maintainers.invite": ({ detail }) => `invited ${maintainer(detail)} to edit the website`,
  "maintainers.cancel": ({ detail }) =>
    `canceled a website-maintainer invitation for ${maintainer(detail)}`,
  "maintainers.revoke": ({ detail }) => `removed ${maintainer(detail)}'s website access`,
};

/* ---- Row assembly ---- */

interface Context {
  readonly event: BusinessEvent;
  readonly category: ActivityCategory;
  readonly entity: string;
  readonly entityId: string | null;
  readonly actor: string;
  readonly actorName: string | null;
  readonly via: ActivityRow["via"];
  readonly patientName: string | null;
  readonly recordHref: string | null;
  readonly baseSearch: readonly (string | null)[];
  readonly names: Names;
  readonly now: Date;
}

interface RowPart {
  readonly id?: string;
  readonly icon: ActivityIcon;
  readonly sentence: string;
  readonly bold?: readonly (string | null)[];
  readonly change?: ActivityRow["change"];
  readonly scheduleHref?: string | null;
  readonly providerIds?: readonly (string | null)[];
  readonly extraSearch?: readonly (string | null)[];
}

function prepared(ctx: Context, part: RowPart): PreparedRow {
  return {
    row: {
      id: part.id ?? ctx.event.id,
      occurredAt: ctx.event.occurredAt,
      category: ctx.category,
      actor: ctx.actor,
      via: ctx.via,
      icon: part.icon,
      sentence: part.sentence,
      bold: nonEmpty(part.bold ?? [ctx.patientName]),
      change: part.change ?? null,
      recordHref: ctx.recordHref,
      scheduleHref: part.scheduleHref ?? null,
    },
    providerIds: nonEmpty(part.providerIds ?? []),
    searchText: nonEmpty([...ctx.baseSearch, ...(part.extraSearch ?? [])]).join(" "),
  };
}

function appointmentEntry(ctx: Context): PreparedRow {
  const { event, names, patientName, via } = ctx;
  const before = asJsonObject(event.details.before);
  const after = asJsonObject(event.details.after);
  const current = after ?? before;
  const providerId = text(current, "provider_id");
  const priorProviderId = text(before, "provider_id");
  const moved = priorProviderId !== null && priorProviderId !== providerId;
  const providerName = nameOf(names.practice.providers, providerId);
  const priorProviderName = moved ? nameOf(names.practice.providers, priorProviderId) : null;
  const locationName = nameOf(names.practice.offices, text(current, "location_id"));
  const typeName = nameOf(names.practice.types, text(current, "type_id"));
  const start = text(current, "starts_at");
  const action = appointmentActionOf(event.undid ?? event.action);
  return prepared(ctx, {
    icon: action ?? "activity",
    sentence:
      action === null
        ? `${event.action} (${ctx.entity})`
        : appointmentSentence(action, via, patientName ?? "a patient", start, providerName),
    bold: [patientName, providerName],
    change:
      action === null
        ? null
        : {
            before:
              before === null
                ? "No appointment"
                : appointmentState(before, priorProviderName ?? providerName),
            after: after === null ? "No appointment" : appointmentState(after, providerName),
          },
    scheduleHref: start === null ? null : `/admin/schedule?view=day&date=${practiceDate(start)}`,
    providerIds: [providerId, moved ? priorProviderId : null],
    extraSearch: [providerName, priorProviderName, locationName, typeName],
  });
}

function scheduleEntries(ctx: Context): readonly PreparedRow[] {
  const { event, entity, entityId, names } = ctx;
  const action = event.action.slice("scheduling.".length);
  const { before: rawBefore = null, after: rawAfter = null } = event.details;
  const before = objectOf(rawBefore);
  const after = objectOf(rawAfter);
  const named = recordName(after) ?? recordName(before);
  const make = (
    id: string,
    rowEntity: string,
    providerId: string | null,
    locationName: string | null,
    typeName: string | null,
    hasBefore: boolean,
  ): PreparedRow => {
    const providerName = nameOf(names.practice.providers, providerId);
    const type = typeName ?? named;
    return prepared(ctx, {
      id,
      icon: "schedule",
      sentence:
        lookup(
          SCHEDULE_PHRASES,
          action,
        )?.({
          action,
          entity: rowEntity,
          hasBefore,
          before,
          after,
          provider: providerName ?? named ?? "a provider",
          location: locationName ?? named ?? "an office",
          theType: type === null ? "an appointment type" : `the ${type} appointment type`,
        }) ?? `${action} (${rowEntity})`,
      bold: [ctx.patientName, providerName],
      providerIds: [providerId],
      extraSearch: [providerName, locationName, typeName],
    });
  };
  const moved = (asJsonArray(event.details.moved) ?? []).flatMap((id) => asJsonString(id) ?? []);
  return [
    make(
      event.id,
      entity,
      entity === "provider" ? entityId : null,
      entity === "location" ? nameOf(names.practice.offices, entityId) : null,
      entity === "appointment_type" ? nameOf(names.practice.types, entityId) : null,
      rawBefore !== null,
    ),
    ...moved.map((id) => make(`${event.id}:${id}`, "provider", id, null, null, false)),
  ];
}

const PATIENT_PHRASES: Readonly<Record<string, (who: string, archived: boolean | null) => string>> =
  {
    create: (who) => `added ${who} as a patient`,
    update: (who) => `updated ${possessive(who)} details`,
    set_archived: (who, archived) => `${archived === true ? "archived" : "restored"} ${who}`,
    link_request: (who) => `linked a request to ${who}`,
    unlink_request: (who) => `unlinked a request from ${who}`,
  };

function patientEntry(ctx: Context): PreparedRow {
  const action = ctx.event.action.slice("patient.".length);
  const archived = asJsonBoolean(ctx.event.details.archived);
  return prepared(ctx, {
    icon: "user",
    sentence:
      lookup(PATIENT_PHRASES, action)?.(ctx.patientName ?? "a patient", archived) ??
      `${action} (patient)`,
    change:
      action === "set_archived" && archived !== null
        ? { before: archived ? "Active" : "Archived", after: archived ? "Archived" : "Active" }
        : null,
  });
}

function auditIcon(action: string, category: ActivityCategory, entity: string): ActivityIcon {
  if (category === "settings") return "settings";
  if (action === "auth.sign_in") return "user";
  if (action === "request.create") return "mail";
  if (action === "request.call_outcome") return "phone";
  if (category === "requests") return "request";
  return entity.startsWith("staff") ? "staff" : "activity";
}

function auditEntry(ctx: Context): PreparedRow {
  const { event, entity, entityId, names, actorName, now } = ctx;
  const email =
    entity === "staff" && entityId !== null ? names.staff.emails.get(entityId) : undefined;
  const subjectStaffName = email === undefined ? null : (names.staff.names.get(email) ?? null);
  const recipientEmail =
    entity === "recipient"
      ? (names.recipients.find(({ id }) => id === entityId)?.email ?? null)
      : null;
  const named = entityId !== null && entityId !== "";
  let change: ActivityRow["change"] = null;
  if (event.action === "request.status_change") {
    const label = (raw: string | null) => {
      if (raw === null) return null;
      const status = parseRequestStatus(raw);
      return status === null ? raw : STATUS_LABELS[status];
    };
    const from = label(asJsonString(event.details.from));
    const to = label(asJsonString(event.details.to));
    if (from !== null && to !== null) change = { before: from, after: to };
  }
  return prepared(ctx, {
    icon: auditIcon(event.action, ctx.category, entity),
    sentence:
      lookup(
        AUDIT_PHRASES,
        event.action,
      )?.({
        detail: event.details,
        recipient: (named ? recipientEmail : null) ?? "a notification recipient",
        colleague: (named ? subjectStaffName : null) ?? "a colleague",
        isOwn: named && subjectStaffName !== null && subjectStaffName === actorName,
        now,
      }) ?? `${event.action} ${entity === "request" ? "on a request" : `(${entity})`}`,
    change,
    extraSearch: [subjectStaffName, recipientEmail],
  });
}

function rowsOf(
  event: BusinessEvent,
  names: Names,
  people: People,
  now: Date,
): readonly PreparedRow[] {
  const category = categoryOf(event.action);
  if (category === null) return [];
  const { actor } = event;
  const { entity, id: entityId } = subjectOf(event);
  const requestId = idAmong(event, "Task");
  const request = requestId === null ? undefined : people.requests.get(requestId);
  const patientId = patientOf(event) ?? request?.patientId ?? null;
  const actorEmail = "service" in actor ? actor.service : authorEmail(names.staff, actor);
  const actorName = names.staff.names.get(actorEmail) ?? null;
  const isUndo =
    event.undid !== null ||
    event.action.endsWith(".undo") ||
    event.details.command === "undo_latest_transition";
  const patientName = patientId === null ? null : (people.patients.get(patientId) ?? null);
  const ctx: Context = {
    event,
    category,
    entity,
    entityId,
    actor: actorName !== null && actorName !== "" ? actorName : actorEmail,
    actorName,
    via: isUndo ? "undo" : "service" in actor ? "system" : null,
    patientName,
    recordHref:
      patientId !== null
        ? `/admin/schedule?patient=${patientId}`
        : requestId !== null
          ? `/admin/schedule?request=${requestId}`
          : null,
    baseSearch: [
      wordsFor(event.action),
      event.undid === null ? null : wordsFor(event.undid),
      actorName,
      actorEmail,
      patientName,
      request?.name ?? null,
    ],
    names,
    now,
  };
  if (category === "appointments") return [appointmentEntry(ctx)];
  if (category === "schedule") return scheduleEntries(ctx);
  if (event.action.startsWith("patient.")) return [patientEntry(ctx)];
  return [auditEntry(ctx)];
}

/** The prepared rows each of these events makes, in the same order. */
export async function toRows(
  reader: FhirReader,
  events: readonly BusinessEvent[],
  names: Names,
  now: Date,
): Promise<readonly { readonly event: BusinessEvent; readonly rows: readonly PreparedRow[] }[]> {
  const people = await readPeople(reader, events);
  return events.map((event) => ({ event, rows: rowsOf(event, names, people, now) }));
}

const PATIENT_FIELDS: readonly (readonly [string, (patient: StoredPatient) => string | null])[] = [
  ["Name", ({ name }) => name],
  [
    "Date of birth",
    ({ dateOfBirth }) => (dateOfBirth === null ? null : calendarDayLabel(dateOfBirth)),
  ],
  ["Phone", ({ phone }) => phone],
  ["Email", ({ email }) => email],
];

function diffPatient(
  before: StoredPatient,
  after: StoredPatient,
): Readonly<{ before: string; after: string }> | null {
  const value = (read: (p: StoredPatient) => string | null, p: StoredPatient) => {
    const raw = read(p);
    return raw === null || raw === "" ? "none" : raw;
  };
  const changed = PATIENT_FIELDS.filter(([, read]) => value(read, before) !== value(read, after));
  if (changed.length === 0) return null;
  const format = (p: StoredPatient) =>
    changed.map(([label, read]) => `${label} ${value(read, p)}`).join(" · ");
  return { before: format(before), after: format(after) };
}

const changeOf = (patientId: string, changeId: string) => `${patientId} ${changeId}`;

/** Before/after diff for each `patient.update` event, read directly from Patient FHIR `_history`. */
export async function readPatientChanges(
  reader: FhirReader,
  events: readonly BusinessEvent[],
): Promise<ReadonlyMap<string, Readonly<{ before: string; after: string }>>> {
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
        const diff = diffPatient(fromPatient(before), fromPatient(version));
        return diff === null ? [] : [[changeOf(version.id, changeId), diff] as const];
      }),
    ),
  );
  return new Map(
    updates.flatMap((event) => {
      const patientId = patientOf(event);
      if (event.changeId === null || patientId === null) return [];
      const diff = changes.get(changeOf(patientId, event.changeId));
      return diff === undefined ? [] : [[event.id, diff] as const];
    }),
  );
}
