/* The audit record's sentences (issue #357): one audited action as plain words after the actor's name. Browser-safe. */

import type { ActivityRow } from "@/domains/activity/contract/activity-contracts";
import {
  OUTCOME_HISTORY_LABELS,
  STATUS_LABELS,
  followUpShortLabel,
  stateLabel,
} from "@/domains/requests/contract/format";
import { requestCount } from "@/domains/requests/contract/home-line";
import {
  formatStatusList,
  parsePrintStatusSelection,
} from "@/domains/requests/contract/print-selection";
import { normalizeRequestState, parseRequestStatus } from "@/domains/requests/contract/workflow";
import { TOUR_LABELS } from "@/domains/staff/contract/tours";
import { asJsonBoolean, asJsonNumber, asJsonString } from "@/platform/json";
import type { JsonObject } from "@/platform/json";
import { parseStaffTour } from "@/platform/session/tours";

interface AuditFacts {
  readonly detail: JsonObject;
  readonly recipient: string;
  readonly colleague: string;
  readonly isOwn: boolean;
  readonly now: Date;
}

type Phrase = (facts: AuditFacts) => string | null;

const isCallOutcomeId = (value: string): value is keyof typeof OUTCOME_HISTORY_LABELS =>
  Object.hasOwn(OUTCOME_HISTORY_LABELS, value);

function tourName(detail: JsonObject): string | null {
  const tour = parseStaffTour(asJsonString(detail.tour) ?? "");
  return tour === null ? null : TOUR_LABELS[tour].toLowerCase();
}

const maintainer = (detail: JsonObject) => asJsonString(detail.target_login) ?? "a maintainer";

function statusChange({ detail }: AuditFacts): string {
  const to = asJsonString(detail.to) ?? "";
  if (to === "closed" && detail.legacy_unclassified_close === true)
    return "closed a request without an outcome";
  const status = parseRequestStatus(to);
  return `marked a request ${status === null ? to : STATUS_LABELS[status]}`;
}

const CALL_OUTCOMES: ReadonlyMap<string, (followUp: string) => string> = new Map<
  string,
  (followUp: string) => string
>([
  ["reached_follow_up", (f) => `reached the patient on a request${f}`],
  ["voicemail", (f) => `left a voicemail on a request${f}`],
  ["no_answer", (f) => `got no answer on a request${f}`],
  ["wont_schedule", () => "closed a request — patient won't schedule"],
  ["not_actionable", () => "closed a request — duplicate or not actionable"],
  ["scheduled_transferred", () => "finished a request — appointment was booked"],
]);

function callOutcome({ detail, now }: AuditFacts): string {
  const outcome = asJsonString(detail.outcome) ?? "";
  const followUpAt = asJsonString(detail.follow_up_at);
  const followUp =
    followUpAt !== null && followUpAt !== ""
      ? ` — call again ${followUpShortLabel(followUpAt, now)}`
      : "";
  return (
    CALL_OUTCOMES.get(outcome)?.(followUp) ??
    `recorded an outcome on a request${isCallOutcomeId(outcome) ? ` — ${OUTCOME_HISTORY_LABELS[outcome]}` : ""}`
  );
}

function printPacketSentence({ detail }: AuditFacts): string {
  const count = asJsonNumber(detail.row_count);
  const filter = asJsonString(detail.status_filter);
  if (filter === null && Array.isArray(detail.request_ids))
    return `prepared a print packet of ${requestCount(count ?? detail.request_ids.length)}`;
  const countText = count === null ? "" : ` (${requestCount(count)})`;
  const selection = parsePrintStatusSelection(filter ?? undefined);
  if (
    selection === "default" ||
    (Array.isArray(selection) && selection.length === 1 && selection[0] === "new")
  )
    return `prepared the New-request print packet${countText}`;
  if (Array.isArray(selection))
    return `prepared a print packet of ${formatStatusList(selection, STATUS_LABELS)}${countText}`;
  return `prepared a request print packet${countText}`;
}

const WORKFLOW_COMMANDS: ReadonlyMap<string, string> = new Map([
  ["record_contact_attempt", "recorded a contact attempt on a request"],
  ["confirm_booking_handoff", "marked a request Scheduled"],
  ["record_contact_and_close", "recorded a contact attempt and closed a request"],
  ["close_request", "closed a request"],
  ["reopen_request", "reopened a request"],
  ["set_call_again", "corrected the call-again time on a request"],
  ["classify_legacy_closure", "classified a closed request"],
]);

function workflowCommand({ detail }: AuditFacts): string | null {
  const command = asJsonString(detail.command) ?? "";
  if (command === "undo_latest_transition") {
    const restored = normalizeRequestState(asJsonString(detail.to) ?? "");
    return restored === null
      ? "undid the last change on a request"
      : `undid the last change on a request — back to ${stateLabel(restored)}`;
  }
  return WORKFLOW_COMMANDS.get(command) ?? null;
}

const PHRASES: ReadonlyMap<string, Phrase> = new Map<string, Phrase>([
  ["auth.sign_in", () => "signed in"],
  ["request.create", () => "added an appointment request"],
  ["request.status_change", statusChange],
  [
    "request.close",
    ({ detail }) =>
      `closed a request — ${detail.disposition === "converted" ? "appointment booked" : "no appointment booked"}`,
  ],
  ["request.call_outcome", callOutcome],
  ["request.note", () => "added a note to a request"],
  ["request.authorized_delete", () => "deleted a request early (authorized)"],
  ["request.retention_delete", () => "a request was removed by the retention policy"],
  [
    "request.retention_hold",
    ({ detail }) =>
      `${asJsonBoolean(detail.held) === false ? "released" : "placed"} a legal hold on a request`,
  ],
  ["request.workflow_command", workflowCommand],
  [
    "requests.export",
    ({ detail }) => {
      const count = asJsonNumber(detail.row_count);
      return `exported the request list${count === null ? "" : ` (${requestCount(count)})`}`;
    },
  ],
  ["requests.print_new", printPacketSentence],
  ["recipients.add", ({ recipient }) => `added ${recipient} to notification emails`],
  ["recipients.remove", ({ recipient }) => `removed ${recipient} from notification emails`],
  [
    "recipients.toggle",
    ({ detail, recipient }) =>
      `${asJsonBoolean(detail.to) === true ? "resumed" : "paused"} notification emails for ${recipient}`,
  ],
  ["recipients.label_update", ({ recipient }) => `renamed ${recipient} on the notification list`],
  ["staff.invite", ({ colleague }) => `invited ${colleague} to the portal`],
  ["staff.onboard", () => "completed portal setup"],
  ["staff.deactivate", ({ colleague }) => `deactivated ${colleague}'s portal access`],
  ["staff.role", ({ colleague }) => `changed ${colleague}'s role`],
  [
    "staff.password_reset",
    ({ colleague, isOwn }) =>
      isOwn ? "chose a new password" : `sent ${colleague} a password reset link`,
  ],
  ["staff.sign_in_reset", ({ colleague }) => `reset ${colleague}'s password and authenticator`],
  ["staff.setup_link", ({ colleague }) => `opened a setup link to hand to ${colleague}`],
  [
    "staff.tour_dismiss",
    ({ detail }) => {
      const tour = tourName(detail);
      return tour === null ? "dismissed the portal tour nudge" : `skipped the ${tour}`;
    },
  ],
  [
    "staff.tour_restart",
    ({ detail }) => {
      const tour = tourName(detail);
      return tour === null ? "restarted the portal tour" : `started the ${tour}`;
    },
  ],
  ["staff.tour_complete", ({ detail }) => `finished the ${tourName(detail) ?? "portal tour"}`],
  ["maintainers.invite", ({ detail }) => `invited ${maintainer(detail)} to edit the website`],
  [
    "maintainers.cancel",
    ({ detail }) => `canceled a website-maintainer invitation for ${maintainer(detail)}`,
  ],
  ["maintainers.revoke", ({ detail }) => `removed ${maintainer(detail)}'s website access`],
]);

export function auditSentence(row: Readonly<ActivityRow>, now: Date): string {
  const named = row.entityId !== null && row.entityId !== "";
  const words = PHRASES.get(row.action)?.({
    detail: row.detail ?? {},
    recipient: (named ? row.recipientEmail : null) ?? "a notification recipient",
    colleague: (named ? row.subjectStaffName : null) ?? "a colleague",
    isOwn: named && row.subjectStaffName !== null && row.subjectStaffName === row.actorName,
    now,
  });
  return words ?? `${row.action} ${row.entity === "request" ? "on a request" : `(${row.entity})`}`;
}
