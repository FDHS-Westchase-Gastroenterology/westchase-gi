/* The Activity log's words (issue #357): one plain sentence per row, read after the actor's
   name. Browser-safe: the page and its rows both import it. */

import type {
  ActivityRow,
  AppointmentAction,
} from "@/domains/activity/contract/activity-contracts";
import { STATUS_LABELS } from "@/domains/requests/contract/format";
import { parseRequestStatus } from "@/domains/requests/contract/workflow";
import { clockMarks } from "@/domains/scheduling/hours";
import {
  asJsonArray,
  asJsonBoolean,
  asJsonNumber,
  asJsonObject,
  asJsonString,
} from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import {
  appointmentAt,
  calendarFormat,
  cardDay,
  fullDay,
  noon,
  practiceDate,
  practiceMinute,
  practiceTime,
  shortDate,
} from "@/platform/time/week-calendar";

import { auditSentence } from "./audit-sentences";

const isCalendarDate = (date: string) => !Number.isNaN(noon(date).getTime());
const calendarDayLabel = (date: string) => (isCalendarDate(date) ? shortDate(date) : date);
const weekdayName = calendarFormat({ weekday: "long" });
const weekdayOf = (date: string) => (isCalendarDate(date) ? weekdayName(date) : "weekday");
const objectOf = (value: Json | null | undefined): JsonObject =>
  value === null || value === undefined ? {} : (asJsonObject(value) ?? {});
const possessive = (name: string) => `${name}'s`;
const patientOf = (row: Readonly<ActivityRow>) => row.patientName ?? "a patient";
const recordName = (record: JsonObject) =>
  asJsonString(objectOf(record.provider).name) ?? asJsonString(record.name);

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

function appointmentSentence(row: Readonly<ActivityRow>, action: AppointmentAction): string {
  const patient = patientOf(row);
  const slot = row.appointmentStart === null ? null : appointmentAt(row.appointmentStart);
  const when = slot === null ? "" : ` for ${slot}`;
  const withWhom = row.providerName === null ? "" : ` with ${row.providerName}`;
  const visit = slot === null ? "" : `${slot} `;
  if (row.via === "undo") {
    return (
      {
        booked: `undid booking ${patient}${when}`,
        moved: `undid moving ${patient}${slot === null ? "" : ` — back to ${slot}`}${withWhom}`,
        cancelled: `undid cancelling ${possessive(patient)} ${visit}appointment`,
        checked_in: `undid checking in ${patient}${when}`,
        no_show: `undid marking ${patient} a no-show${when}`,
        completed: `undid completing ${possessive(patient)} ${visit}visit`,
      } satisfies Record<AppointmentAction, string>
    )[action];
  }
  return (
    {
      booked: `booked ${patient}${when}${withWhom}`,
      moved: `moved ${patient}${slot === null ? "" : ` to ${slot}`}${withWhom}`,
      cancelled: `cancelled ${possessive(patient)} ${visit}appointment${withWhom}`,
      checked_in: `checked in ${patient}${when}${withWhom}`,
      no_show: `marked ${patient} a no-show${when}${withWhom}`,
      completed: `completed ${possessive(patient)} ${visit}visit${withWhom}`,
    } satisfies Record<AppointmentAction, string>
  )[action];
}

interface ScheduleFacts {
  readonly row: Readonly<ActivityRow>;
  readonly before: JsonObject;
  readonly after: JsonObject;
  readonly provider: string;
  readonly location: string;
  readonly theType: string;
}

const timeOffSentence = ({ row, before, after, provider }: ScheduleFacts) => {
  const adding = row.action === "add_time_off";
  const span = diffItems(before, after, "exceptions", adding).at(0);
  const label =
    span === undefined
      ? ""
      : spanLabel(asJsonString(span.startsAt) ?? "", asJsonString(span.endsAt) ?? "");
  return `${adding ? "added" : "removed"} time off for ${provider}${label === "" ? "" : `, ${label}`}`;
};

const closureSentence = ({ row, before, after, location }: ScheduleFacts) => {
  const adding = row.action === "add_location_closure";
  const days = diffItems(before, after, "closures", adding)
    .flatMap((closure) => {
      const day = asJsonString(closure.closedOn);
      return day === null ? [] : [day];
    })
    .toSorted();
  const first = days.at(0);
  const last = days.at(-1);
  const on =
    first === undefined || last === undefined
      ? ""
      : first === last
        ? ` on ${calendarDayLabel(first)}`
        : ` from ${calendarDayLabel(first)} to ${calendarDayLabel(last)}`;
  return `${adding ? "closed" : "reopened"} ${location}${on}`;
};

const locationSaveSentence = ({ row, provider, location }: ScheduleFacts) =>
  row.entity === "provider"
    ? `moved ${possessive(provider)} hours to match new office hours`
    : `updated ${possessive(location)} details and hours`;

const SCHEDULE_PHRASES: ReadonlyMap<string, (facts: ScheduleFacts) => string> = new Map([
  ["add_provider", ({ provider }) => `added ${provider} to the schedule`],
  ["set_provider_profile", ({ provider }) => `updated ${possessive(provider)} profile`],
  ["retire_provider", ({ provider }) => `retired ${provider}`],
  ["restore_provider", ({ provider }) => `restored ${provider} to the schedule`],
  ["set_provider_weekly_hours", ({ provider }) => `changed ${possessive(provider)} weekly hours`],
  ["save_provider", ({ provider }) => `updated ${possessive(provider)} hours and time off`],
  ["add_time_off", timeOffSentence],
  ["remove_time_off", timeOffSentence],
  ["set_provider_types", ({ provider }) => `changed which appointment types ${provider} sees`],
  [
    "save_appointment_type",
    ({ row, theType }) => `${row.before === null ? "added" : "changed"} ${theType}`,
  ],
  ["reorder_appointment_types", ({ theType }) => `moved ${theType} in the booking order`],
  [
    "set_appointment_type_active",
    ({ after, theType }) =>
      `turned ${asJsonBoolean(after.active) === false ? "off" : "on"} ${theType}`,
  ],
  ["delete_appointment_type", ({ theType }) => `deleted ${theType}`],
  ["save_location", locationSaveSentence],
  ["save_location_details", locationSaveSentence],
  [
    "retire_location",
    ({ row, provider, location }) =>
      row.entity === "provider"
        ? `ended ${possessive(provider)} hours at a retired office`
        : `retired ${location}`,
  ],
  ["restore_location", ({ location }) => `restored ${location}`],
  ["add_location_closure", closureSentence],
  ["remove_location_closure", closureSentence],
  [
    "set_provider_day_hours",
    ({ after, provider }) => {
      const dayHours = objectOf(after.dayHours);
      const date = asJsonString(dayHours.date);
      if (date === null) return `changed ${possessive(provider)} hours`;
      return asJsonString(dayHours.scope) === "weekday_from"
        ? `changed ${possessive(provider)} ${weekdayOf(date)} hours from ${calendarDayLabel(date)}`
        : `changed ${possessive(provider)} hours for ${calendarDayLabel(date)}`;
    },
  ],
  [
    "set_booking_interval",
    ({ after }) => {
      const minutes = asJsonNumber(after.bookingIntervalMinutes);
      return minutes === null
        ? "changed when openings start"
        : `set openings to start ${clockMarks(minutes)}`;
    },
  ],
  ["undo", ({ provider }) => `undid a change to ${possessive(provider)} hours`],
]);

function scheduleSentence(row: Readonly<ActivityRow>): string {
  const before = objectOf(row.before);
  const after = objectOf(row.after);
  const named = recordName(after) ?? recordName(before);
  const type = row.appointmentTypeName ?? named;
  return (
    SCHEDULE_PHRASES.get(row.action)?.({
      row,
      before,
      after,
      provider: row.providerName ?? named ?? "a provider",
      location: row.locationName ?? named ?? "an office",
      theType: type === null ? "an appointment type" : `the ${type} appointment type`,
    }) ?? `${row.action} (${row.entity})`
  );
}

const PATIENT_PHRASES: ReadonlyMap<
  string,
  (row: Readonly<ActivityRow>, patient: string) => string
> = new Map([
  ["create", (_, patient) => `added ${patient} as a patient`],
  ["update", (_, patient) => `updated ${possessive(patient)} details`],
  [
    "set_archived",
    (row, patient) =>
      `${asJsonString(objectOf(row.after).archived_at) !== null ? "archived" : "restored"} ${patient}`,
  ],
  ["link_request", (_, patient) => `linked a request to ${patient}`],
  ["unlink_request", (_, patient) => `unlinked a request from ${patient}`],
]);

export function phraseActivityRow(row: Readonly<ActivityRow>, now: Date): string {
  if (row.source === "scheduling")
    return row.appointmentAction === null
      ? scheduleSentence(row)
      : appointmentSentence(row, row.appointmentAction);
  if (row.source === "patient")
    return PATIENT_PHRASES.get(row.action)?.(row, patientOf(row)) ?? `${row.action} (patient)`;
  return auditSentence(row, now);
}

export function activityActor(row: Readonly<ActivityRow>): string {
  return row.actorName !== null && row.actorName !== "" ? row.actorName : row.actorEmail;
}

export function activityDayBand(iso: string, now: Date): string {
  const day = practiceDate(iso);
  const long = fullDay(iso);
  if (day === practiceDate(now)) return `Today · ${long}`;
  if (day === practiceDate(now.getTime() - 86_400_000)) return `Yesterday · ${long}`;
  return long;
}

export function activityInitials(name: string): string {
  const words = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter((word) => word !== "" && !/^dr\.?$/i.test(word));
  const first = words.at(0)?.at(0) ?? "";
  const last = words.length > 1 ? (words.at(-1)?.at(0) ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

export function activityMeta(row: Readonly<ActivityRow>): string {
  const how =
    row.via === "undo" ? " · Undid an earlier change" : row.via === "system" ? " · Automatic" : "";
  return `${activityActor(row)} · ${appointmentAt(row.occurredAt)}${how}`;
}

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
  const state = status === "scheduled" ? "" : ` · ${APPOINTMENT_STATUS_LABELS[status] ?? status}`;
  return `${appointmentAt(startsAt)}${withWhom}${state}`;
}

const PATIENT_FIELDS = [
  ["name", "Name"],
  ["date_of_birth", "Date of birth"],
  ["phone", "Phone"],
  ["email", "Email"],
] as const;

function patientFieldValue(record: JsonObject, field: string): string {
  const value = asJsonString(record[field]);
  if (value === null || value === "") return "none";
  return field === "date_of_birth" ? calendarDayLabel(value) : value;
}

export function activityChange(
  row: Readonly<ActivityRow>,
): Readonly<{ before: string; after: string }> | null {
  if (row.source === "scheduling" && row.appointmentAction !== null) {
    const before = asJsonObject(row.before ?? null);
    const after = asJsonObject(row.after ?? null);
    return {
      before:
        before === null
          ? "No appointment"
          : appointmentState(before, row.priorProviderName ?? row.providerName),
      after: after === null ? "No appointment" : appointmentState(after, row.providerName),
    };
  }
  if (row.source === "patient") {
    const before = objectOf(row.before);
    const after = objectOf(row.after);
    if (row.action === "set_archived") {
      const state = (record: JsonObject) =>
        asJsonString(record.archived_at) === null ? "Active" : "Archived";
      return { before: state(before), after: state(after) };
    }
    if (row.action !== "update") return null;
    const changed = PATIENT_FIELDS.filter(
      ([field]) => patientFieldValue(before, field) !== patientFieldValue(after, field),
    );
    if (changed.length === 0) return null;
    const read = (record: JsonObject) =>
      changed.map(([field, label]) => `${label} ${patientFieldValue(record, field)}`).join(" · ");
    return { before: read(before), after: read(after) };
  }
  if (row.action === "request.status_change" && row.detail !== null) {
    const label = (raw: string | null) => {
      if (raw === null) return null;
      const status = parseRequestStatus(raw);
      return status === null ? raw : STATUS_LABELS[status];
    };
    const from = label(asJsonString(row.detail.from));
    const to = label(asJsonString(row.detail.to));
    return from === null || to === null ? null : { before: from, after: to };
  }
  return null;
}

export const TECHNICAL_RECORD_SUMMARY_ID = "audit-page-summary";

export function technicalRecordHref(baseHref: string, page: number): string {
  const [path = "/admin/audit", query = ""] = baseHref.split("?");
  const params = new URLSearchParams(query);
  params.delete("page");
  if (page > 1) params.set("page", String(page));
  const search = params.toString().replaceAll("%2C", ",");
  return `${path}${search === "" ? "" : `?${search}`}#${TECHNICAL_RECORD_SUMMARY_ID}`;
}
