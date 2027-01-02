import "server-only";

import {
  ACTIVITY_CATEGORIES,
  APPOINTMENT_ACTIONS,
} from "@/domains/activity/contract/activity-contracts";
import type {
  ActivityCategory,
  ActivityFilters,
  AppointmentAction,
} from "@/domains/activity/contract/activity-contracts";

/* Which audited actions the log lists, and under which heading. Everything else, such as clinical
   notes and deliveries, is only in the Technical record. */

const APPOINTMENT_CODES = {
  booked: "appointment.book",
  moved: "appointment.reschedule",
  cancelled: "appointment.cancel",
  checked_in: "appointment.check_in",
  no_show: "appointment.no_show",
  completed: "appointment.complete",
} as const satisfies Record<AppointmentAction, string>;

const ACTION_OF: ReadonlyMap<string, AppointmentAction> = new Map(
  APPOINTMENT_ACTIONS.map((action) => [APPOINTMENT_CODES[action], action] as const),
);

export const SIGN_IN = "auth.sign_in";

const LISTED: Readonly<Record<ActivityCategory, readonly string[]>> = {
  appointments: [...Object.values(APPOINTMENT_CODES), "appointment.undo"],
  requests: [
    "request.create",
    "request.workflow_command",
    "request.note",
    "requests.print_new",
    "patient.create",
    "patient.update",
    "patient.set_archived",
    "patient.link_request",
    "patient.unlink_request",
    "request.authorized_delete",
    "request.retention_delete",
    "request.retention_hold",
    // From before requests were worked by commands.
    "request.status_change",
    "request.close",
    "request.call_outcome",
  ],
  schedule: [
    "scheduling.add_provider",
    "scheduling.set_provider_profile",
    "scheduling.retire_provider",
    "scheduling.restore_provider",
    "scheduling.set_provider_weekly_hours",
    "scheduling.set_provider_day_hours",
    "scheduling.add_time_off",
    "scheduling.remove_time_off",
    "scheduling.set_provider_types",
    "scheduling.save_appointment_type",
    "scheduling.reorder_appointment_types",
    "scheduling.set_appointment_type_active",
    "scheduling.delete_appointment_type",
    "scheduling.save_location_details",
    "scheduling.retire_location",
    "scheduling.restore_location",
    "scheduling.add_location_closure",
    "scheduling.remove_location_closure",
    "scheduling.set_booking_interval",
    "scheduling.undo",
    // From before each part of a provider was saved on its own.
    "scheduling.save_provider",
    "scheduling.save_location",
  ],
  sign_ins: [SIGN_IN],
  settings: [
    "requests.export",
    "recipients.add",
    "recipients.remove",
    "recipients.toggle",
    "recipients.label_update",
    "staff.invite",
    "staff.onboard",
    "staff.deactivate",
    "staff.role",
    "staff.password_reset",
    "staff.sign_in_reset",
    "staff.setup_link",
    "staff.tour_restart",
    "staff.tour_dismiss",
    "staff.tour_complete",
    "maintainers.invite",
    "maintainers.cancel",
    "maintainers.revoke",
  ],
};

const CATEGORY_OF: ReadonlyMap<string, ActivityCategory> = new Map(
  ACTIVITY_CATEGORIES.flatMap((category) =>
    LISTED[category].map((code) => [code, category] as const),
  ),
);

export const categoryOf = (code: string): ActivityCategory | null => CATEGORY_OF.get(code) ?? null;

/** What happened to an appointment; for an Undo, what it took back. */
export const appointmentActionOf = (code: string): AppointmentAction | null =>
  ACTION_OF.get(code) ?? null;

/** Words that find a heading's changes, beside those of the action itself. */
const CATEGORY_WORDS: Readonly<Record<ActivityCategory, string>> = {
  appointments: "appointment appointments",
  requests: "request requests patient patients",
  schedule: "schedule hours",
  sign_ins: "sign in signed in sign ins",
  settings: "settings",
};

const APPOINTMENT_WORDS: Readonly<Record<AppointmentAction, string>> = {
  booked: "booked book",
  moved: "moved rescheduled reschedule",
  cancelled: "cancelled canceled cancel",
  checked_in: "checked in check in arrived",
  no_show: "no show",
  completed: "completed complete",
};

/** Everything a search may call an action by. */
export function wordsFor(code: string): string {
  const category = categoryOf(code);
  const appointment = appointmentActionOf(code);
  return [
    code.replaceAll(/[._]/gu, " "),
    ...(category === null ? [] : [CATEGORY_WORDS[category]]),
    ...(appointment === null ? [] : [APPOINTMENT_WORDS[appointment]]),
  ].join(" ");
}

/** The actions a reader asked for, among those they may see at all. */
export function codesFor(
  isAdmin: boolean,
  {
    categories = [],
    appointmentActions = [],
  }: Pick<ActivityFilters, "appointmentActions" | "categories">,
): readonly string[] {
  const asked = new Set(categories);
  const mayRead = ACTIVITY_CATEGORIES.filter((category) => isAdmin || category !== "settings");
  return mayRead
    .filter((category) => asked.size === 0 || asked.has(category))
    .flatMap((category) =>
      // An Undo is found by the action it took back.
      category === "appointments" && appointmentActions.length > 0
        ? appointmentActions.map((action) => APPOINTMENT_CODES[action])
        : LISTED[category],
    );
}
