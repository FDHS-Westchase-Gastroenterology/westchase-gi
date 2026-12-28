/* The audit record's sentences (issue #357): one audited action as the plain words the Activity
   log reads after the actor's name. activity-model.ts phrases every log row and hands audit rows
   here. Storage codes stay in the Technical record. Browser-safe. */

import type { ActivityRow } from "@/domains/activity/contract/activity-contracts";
import {
  OUTCOME_HISTORY_LABELS,
  STATUS_LABELS,
  followUpShortLabel,
  stateLabel,
} from "@/domains/requests/contract/format";
import {
  formatStatusList,
  parsePrintStatusSelection,
} from "@/domains/requests/contract/print-selection";
import { normalizeRequestState, parseRequestStatus } from "@/domains/requests/contract/workflow";
import { TOUR_LABELS } from "@/domains/staff/contract/tours";
import { asJsonBoolean, asJsonNumber, asJsonString } from "@/platform/json";
import type { JsonObject } from "@/platform/json";
import { parseStaffTour } from "@/platform/session/tours";

/** What an audit row's words are built from. A name that is missing reads as a plain noun. */
interface AuditFacts {
  readonly detail: JsonObject;
  /** The notification recipient's email; a removed recipient has none left to name. */
  readonly recipient: string;
  /** The display name of the staff member the row is about. */
  readonly colleague: string;
  /** Whether they did it to their own account. */
  readonly isOwn: boolean;
  readonly now: Date;
}

/** An action's words, or null when this row has none. */
type Phrase = (facts: AuditFacts) => string | null;

function isCallOutcomeId(value: string): value is keyof typeof OUTCOME_HISTORY_LABELS {
  return Object.hasOwn(OUTCOME_HISTORY_LABELS, value);
}

/** "front desk tour" or "admin tour" from a role tour's audit detail; null for the old tour. */
function tourName(detail: JsonObject): string | null {
  const tour = parseStaffTour(asJsonString(detail.tour) ?? "");
  return tour === null ? null : TOUR_LABELS[tour].toLowerCase();
}

function maintainer(detail: JsonObject): string {
  return asJsonString(detail.target_login) ?? "a maintainer";
}

function statusChange({ detail }: AuditFacts): string {
  const to = asJsonString(detail.to) ?? "";
  if (to === "closed" && detail.legacy_unclassified_close === true) {
    return "closed a request without an outcome";
  }
  const status = parseRequestStatus(to);
  return `marked a request ${status === null ? to : STATUS_LABELS[status]}`;
}

function callOutcome({ detail, now }: AuditFacts): string {
  const outcome = asJsonString(detail.outcome) ?? "";
  const followUpAt = asJsonString(detail.follow_up_at);
  const followUp =
    followUpAt !== null && followUpAt !== ""
      ? ` — call again ${followUpShortLabel(followUpAt, now)}`
      : "";
  switch (outcome) {
    case "reached_follow_up":
      return `reached the patient on a request${followUp}`;
    case "voicemail":
      return `left a voicemail on a request${followUp}`;
    case "no_answer":
      return `got no answer on a request${followUp}`;
    case "wont_schedule":
      return "closed a request — patient won't schedule";
    case "not_actionable":
      return "closed a request — duplicate or not actionable";
    case "scheduled_transferred":
      return "finished a request — appointment was booked";
    default:
      return `recorded an outcome on a request${
        isCallOutcomeId(outcome) ? ` — ${OUTCOME_HISTORY_LABELS[outcome]}` : ""
      }`;
  }
}

function requestCount(count: number): string {
  return `${count} ${count === 1 ? "request" : "requests"}`;
}

function listExport({ detail }: AuditFacts): string {
  const count = asJsonNumber(detail.row_count);
  return `exported the request list${count === null ? "" : ` (${requestCount(count)})`}`;
}

function printPacketSentence({ detail }: AuditFacts): string {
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
}

function workflowCommand({ detail }: AuditFacts): string | null {
  switch (asJsonString(detail.command) ?? "") {
    case "record_contact_attempt":
      return "recorded a contact attempt on a request";
    case "confirm_booking_handoff":
      return "marked a request Scheduled";
    case "record_contact_and_close":
      return "recorded a contact attempt and closed a request";
    case "close_request":
      return "closed a request";
    case "reopen_request":
      return "reopened a request";
    case "set_call_again":
      return "corrected the call-again time on a request";
    case "undo_latest_transition": {
      const restored = normalizeRequestState(asJsonString(detail.to) ?? "");
      return restored === null
        ? "undid the last change on a request"
        : `undid the last change on a request — back to ${stateLabel(restored)}`;
    }
    case "classify_legacy_closure":
      return "classified a closed request";
    default:
      return null;
  }
}

/** Each audit action's words. A Map, so an action named like an object's own method finds none. */
const PHRASES: ReadonlyMap<string, Phrase> = new Map<string, Phrase>([
  ["auth.sign_in", () => "signed in"],
  ["request.create", () => "added an appointment request"],
  ["request.status_change", statusChange],
  [
    "request.close",
    ({ detail }) =>
      `closed a request — ${
        detail.disposition === "converted" ? "appointment booked" : "no appointment booked"
      }`,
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
  ["requests.export", listExport],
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
      // A role tour's skip names the tour. The old single tour's dismissal paired with a
      // Completion row on finish, so it stays in the Technical record.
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

/** One audit row as a plain sentence; a row with no words reads as its stored action. */
export function auditSentence(row: Readonly<ActivityRow>, now: Date): string {
  // A row that points at no one names no one, whatever else it carries.
  const named = row.entityId !== null && row.entityId !== "";
  const words = PHRASES.get(row.action)?.({
    detail: row.detail ?? {},
    recipient: (named ? row.recipientEmail : null) ?? "a notification recipient",
    colleague: (named ? row.subjectStaffName : null) ?? "a colleague",
    isOwn: named && row.subjectStaffName !== null && row.subjectStaffName === row.actorName,
    now,
  });
  const about = row.entity === "request" ? "on a request" : `(${row.entity})`;
  return words ?? `${row.action} ${about}`;
}
