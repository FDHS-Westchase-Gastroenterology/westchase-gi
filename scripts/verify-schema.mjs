/**
 * Checks a hosted database against the schema, grants and RPC contracts this checkout expects.
 *
 *   node scripts/verify-schema.mjs --target branch   Preview Branch: the catalog checks, then the
 *                                                    probes that sign in and write fictional rows
 *   node scripts/verify-schema.mjs --target prod     Production: the catalog checks and the admin
 *                                                    account, observed and never changed
 *
 * The target alone picks the transport. Production has one: the Management API's read-only SQL
 * endpoint. Its configuration holds no project URL, API key or password, so nothing on that path
 * can sign in, call an RPC or write a row. Every probe that does calls `assertPreviewTarget` first.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { z } from "zod";

import { asJsonObject, asJsonString, jsonSchema } from "../src/platform/json.ts";
import { withBranchDatabase } from "./branch-database.mjs";

function providerErrorObject(payload) {
  const parsed = jsonSchema.safeParse(payload);
  if (!parsed.success) return null;
  return asJsonObject(parsed.data);
}

function providerErrorMessage(payload) {
  const object = providerErrorObject(payload);
  if (!object) return null;
  return (
    asJsonString(object.message) ??
    asJsonString(object.msg) ??
    asJsonString(object.error_description) ??
    asJsonString(object.error)
  );
}

function providerErrorCode(payload) {
  const object = providerErrorObject(payload);
  return object ? asJsonString(object.code) : null;
}

const staffProfileRowSchema = z.object({
  user_id: z.string(),
  role: z.string(),
  active: z.boolean(),
  onboarded_at: z.string(),
});
const staffTourRowSchema = z.object({ tour: z.string(), status: z.string() });
const uuidSchema = z.uuid();

export const TABLES = [
  "appointment_type_providers",
  "appointment_types",
  "appointments",
  "audit_log",
  "clinical_command_receipts",
  "clinical_signers",
  "location_closures",
  "location_hours",
  "notification_outbox",
  "notification_recipients",
  "patient_billing_accounts",
  "patient_billing_entries",
  "patient_billing_receipts",
  "patient_clinical_records",
  "patient_clinical_revisions",
  "patient_command_receipts",
  "patient_request_links",
  "patient_revisions",
  "patients",
  "portal_release_states",
  "provider_hours",
  "provider_time_exceptions",
  "request_command_receipts",
  "request_events",
  "request_transitions",
  "requests",
  "scheduling_changes",
  "scheduling_command_receipts",
  "scheduling_locations",
  "scheduling_practice",
  "scheduling_providers",
  "staff_profiles",
  "staff_request_receipts",
  "staff_schedule_preferences",
  "staff_tours",
];

const RETIRED_TABLES = [["registry", "assets"].join("_"), ["registry", "grants"].join("_")];

const POLICIES = [];

export const RPC_SIGNATURES = {
  portal_acknowledge_staff_release: "p_user_id uuid, p_release_id text",
  portal_add_notification_recipient:
    "p_actor_email text, p_email text, p_label text, p_active boolean",
  portal_add_request_note:
    "p_actor_email text, p_request_id uuid, p_note text, p_note_length integer",
  portal_check_intake_rate_limit: "p_client_hash text, p_limit integer, p_window_seconds integer",
  portal_record_analytics_event:
    "p_event text, p_route_template text, p_locale text, p_device_class text",
  portal_close_request: "p_actor_email text, p_request_id uuid, p_disposition text",
  portal_complete_staff_onboarding: "p_user_id uuid",
  portal_create_staff_request: "p_actor_email text, p_idempotency_key uuid, p_request jsonb",
  portal_create_request_with_outbox: "p_request jsonb",
  portal_delete_request_early: "p_actor_email text, p_request_id uuid, p_authorization_ref text",
  portal_execute_request_command:
    "p_actor_email text, p_request_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_fingerprint text, p_decision jsonb, p_note text, p_transition_id uuid",
  portal_apply_request_command:
    "p_actor_email text, p_request_id uuid, p_expected_version bigint, p_idempotency_key uuid, p_fingerprint text, p_decision jsonb, p_note text, p_transition_id uuid",
  portal_check_request_appointment: "",
  portal_execute_patient_command:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_execute_billing_command:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_read_patient_billing: "p_actor_id uuid, p_patient_id uuid, p_before_version bigint",
  portal_execute_clinical_command:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_preserve_clinical_record: "",
  portal_read_clinical_record: "p_actor_id uuid, p_record_id uuid, p_before_version bigint",
  portal_list_patient_clinical_records:
    "p_actor_id uuid, p_patient_id uuid, p_query text, p_status text, p_record_kind text, p_limit integer, p_after_created_at timestamp with time zone, p_after_id uuid",
  portal_list_clinical_signers: "p_actor_id uuid, p_after_user_id uuid, p_limit integer",
  portal_read_request_worklist: "p_actor_id uuid, p_filter jsonb",
  portal_request_worklist_rows:
    "p_query text, p_location text, p_received_from timestamp with time zone, p_received_to timestamp with time zone, p_now timestamp with time zone",
  portal_search_patients:
    "p_actor_id uuid, p_query text, p_archived boolean, p_limit integer, p_after_name text, p_after_id uuid",
  portal_read_patient:
    "p_actor_id uuid, p_patient_id uuid, p_history_before bigint, p_links_after uuid",
  portal_find_people: "p_actor_id uuid, p_query text, p_limit integer",
  portal_name_key: "p_name text",
  portal_read_activity:
    "p_actor_id uuid, p_categories text[], p_appointment_actions text[], p_provider_id uuid, p_from date, p_to date, p_query text, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer",
  portal_activity_rows:
    "p_viewer_email text, p_admin boolean, p_categories text[], p_appointment_actions text[], p_provider_id uuid, p_from timestamp with time zone, p_until timestamp with time zone, p_hits jsonb, p_full integer, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer",
  portal_preserve_appointment_patient: "",
  portal_schedule_allows:
    "p_location_id uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_hours jsonb, p_exceptions jsonb",
  portal_provider_schedule: "p_provider_id uuid",
  portal_save_scheduling_config:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_execute_appointment_command:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_scheduling_catalog:
    "p_actor_id uuid, p_entity text, p_query text, p_active boolean, p_limit integer, p_after_name text, p_after_id uuid",
  portal_read_scheduling_config:
    "p_actor_id uuid, p_entity text, p_id uuid, p_history_before bigint",
  portal_list_appointments:
    "p_actor_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_patient_id uuid, p_provider_id uuid, p_location_id uuid, p_statuses text[], p_limit integer, p_after_start timestamp with time zone, p_after_id uuid",
  portal_read_appointment: "p_actor_id uuid, p_id uuid, p_history_before bigint",
  portal_available_appointment_slots:
    "p_actor_id uuid, p_provider_id uuid, p_location_id uuid, p_date date, p_appointment_type_id uuid, p_patient_id uuid, p_appointment_id uuid, p_interval_minutes integer",
  portal_can_place_appointment:
    "p_actor_id uuid, p_appointment_id uuid, p_provider_id uuid, p_location_id uuid, p_starts_at timestamp with time zone",
  portal_schedule_month_summary:
    "p_actor_id uuid, p_month date, p_location_id uuid, p_appointment_type_id uuid",
  portal_schedule_month_availability:
    "p_actor_id uuid, p_month date, p_appointment_type_id uuid, p_request_location text, p_patient_id uuid",
  portal_schedule_working: "p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid",
  portal_schedule_greedy_opens:
    "p_first date, p_last date, p_provider_ids uuid[], p_location_id uuid, p_type_id uuid",
  portal_schedule_week:
    "p_actor_id uuid, p_week_start date, p_provider_ids uuid[], p_location_id uuid, p_appointment_type_id uuid",
  portal_schedule_day: "p_actor_id uuid, p_date date, p_appointment_type_id uuid",
  portal_schedule_week_provider: "p_actor_id uuid",
  portal_remember_week_provider: "p_actor_id uuid, p_provider_id uuid",
  portal_save_scheduling_settings:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_scheduling_settings: "p_actor_id uuid",
  portal_booking_interval: "",
  portal_set_booking_interval:
    "p_actor_id uuid, p_idempotency_key uuid, p_fingerprint text, p_command jsonb",
  portal_office_hours_allow:
    "p_location_id uuid, p_weekday integer, p_open_minute integer, p_close_minute integer",
  portal_settings_hours_valid: "p_hours jsonb, p_keys text[]",
  portal_scheduling_settings_record: "p_entity text, p_id uuid",
  portal_default_type_providers_for_provider: "",
  portal_default_type_providers_for_type: "",
  portal_log_call_outcome:
    "p_actor_email text, p_request_id uuid, p_outcome text, p_note text, p_follow_up_at timestamp with time zone",
  portal_undo_call_outcome: "p_actor_email text, p_request_id uuid, p_event_id uuid",
  portal_hide_staff_release: "p_user_id uuid, p_release_id text",
  portal_open_staff_release: "p_user_id uuid, p_release_id text",
  portal_prepare_new_request_print_packet: "p_actor_email text",
  portal_preview_data_lifecycle: "p_now timestamp with time zone",
  portal_record_staff_password_reset: "p_user_id uuid",
  portal_record_staff_release_dismiss: "p_user_id uuid, p_release_id text",
  portal_record_staff_release_guide_open: "p_user_id uuid, p_release_id text",
  portal_remove_notification_recipient: "p_actor_email text, p_recipient_id uuid",
  portal_run_data_lifecycle: "p_actor_email text, p_now timestamp with time zone",
  portal_set_request_legal_hold:
    "p_actor_email text, p_request_id uuid, p_held boolean, p_reason text",
  portal_set_staff_tour: "p_user_id uuid, p_tour text, p_status text",
  portal_toggle_notification_recipient: "p_actor_email text, p_recipient_id uuid, p_active boolean",
  portal_update_recipient_label: "p_actor_email text, p_recipient_id uuid, p_label text",
  portal_update_request_status: "p_actor_email text, p_request_id uuid, p_next_status text",
};

const RETIRED_RPC_SIGNATURES = [
  {
    name: ["portal", "create", "registry", "asset"].join("_"),
    signature:
      "p_actor_email text, p_name text, p_kind text, p_repo text, p_live_url text, p_hosting text, p_maintainer text, p_status text, p_notes text",
  },
  {
    name: ["portal", "update", "registry", "asset"].join("_"),
    signature:
      "p_actor_email text, p_asset_id uuid, p_name text, p_kind text, p_repo text, p_live_url text, p_hosting text, p_maintainer text, p_status text, p_notes text",
  },
  {
    name: ["portal", "archive", "registry", "asset"].join("_"),
    signature: "p_actor_email text, p_asset_id uuid",
  },
  {
    name: ["portal", "add", "registry", "grant"].join("_"),
    signature:
      "p_actor_email text, p_asset_id uuid, p_person text, p_role text, p_granted_via text",
  },
  {
    name: ["portal", "deactivate", "registry", "grant"].join("_"),
    signature: "p_actor_email text, p_grant_id uuid",
  },
  // The single portal tour's dismissal, replaced by staff_tours and portal_set_staff_tour.
  { name: "portal_set_staff_tour_dismissed", signature: "p_user_id uuid, p_dismissed boolean" },
];

const RPCS = Object.keys(RPC_SIGNATURES).sort();
export const RPC_RESULTS = {
  portal_acknowledge_staff_release: "boolean",
  portal_add_notification_recipient: "uuid",
  portal_add_request_note: "uuid",
  portal_check_intake_rate_limit: "boolean",
  portal_record_analytics_event: "boolean",
  portal_close_request: "boolean",
  portal_complete_staff_onboarding: "boolean",
  portal_create_staff_request: "uuid",
  portal_create_request_with_outbox: "uuid",
  portal_delete_request_early: "boolean",
  portal_execute_request_command: "jsonb",
  portal_apply_request_command: "jsonb",
  portal_check_request_appointment: "trigger",
  portal_execute_patient_command: "jsonb",
  portal_execute_billing_command: "jsonb",
  portal_read_patient_billing: "jsonb",
  portal_execute_clinical_command: "jsonb",
  portal_preserve_clinical_record: "trigger",
  portal_read_clinical_record: "jsonb",
  portal_list_patient_clinical_records: "jsonb",
  portal_list_clinical_signers: "jsonb",
  portal_read_request_worklist: "jsonb",
  portal_request_worklist_rows:
    "TABLE(id uuid, name text, phone text, location text, preferred_time text, locale text, status text, created_at timestamp with time zone, follow_up_at timestamp with time zone, legacy_review_required boolean, version bigint, last_activity_at timestamp with time zone, last_activity_by text, bucket text, bucket_order integer, ascending_time timestamp with time zone, descending_time timestamp with time zone, patient_id uuid)",
  portal_search_patients: "jsonb",
  portal_read_patient: "jsonb",
  portal_find_people: "jsonb",
  portal_name_key: "text",
  portal_read_activity: "jsonb",
  portal_activity_rows:
    "TABLE(source text, id uuid, occurred_at timestamp with time zone, category text, appointment_action text, actor_email text, action text, patient_id uuid, request_id uuid, provider_id uuid, prior_provider_id uuid, location_id uuid, appointment_type_id uuid, subject_staff_id uuid, recipient_id uuid)",
  portal_preserve_appointment_patient: "trigger",
  portal_schedule_allows: "boolean",
  portal_provider_schedule: "jsonb",
  portal_save_scheduling_config: "jsonb",
  portal_execute_appointment_command: "jsonb",
  portal_scheduling_catalog: "jsonb",
  portal_read_scheduling_config: "jsonb",
  portal_list_appointments: "jsonb",
  portal_read_appointment: "jsonb",
  portal_available_appointment_slots: "jsonb",
  portal_can_place_appointment: "jsonb",
  portal_schedule_month_summary: "jsonb",
  portal_schedule_month_availability: "jsonb",
  portal_schedule_working:
    "TABLE(provider_id uuid, location_id uuid, day date, working tstzmultirange)",
  portal_schedule_greedy_opens:
    "TABLE(provider_id uuid, location_id uuid, day date, starts_at timestamp with time zone, ends_at timestamp with time zone, appointment_type_id uuid)",
  portal_schedule_week: "jsonb",
  portal_schedule_day: "jsonb",
  portal_schedule_week_provider: "jsonb",
  portal_remember_week_provider: "jsonb",
  portal_save_scheduling_settings: "jsonb",
  portal_scheduling_settings: "jsonb",
  portal_booking_interval: "integer",
  portal_set_booking_interval: "jsonb",
  portal_office_hours_allow: "boolean",
  portal_settings_hours_valid: "boolean",
  portal_scheduling_settings_record: "jsonb",
  portal_default_type_providers_for_provider: "trigger",
  portal_default_type_providers_for_type: "trigger",
  portal_log_call_outcome: "uuid",
  portal_undo_call_outcome: "jsonb",
  portal_hide_staff_release: "boolean",
  portal_open_staff_release: "boolean",
  portal_prepare_new_request_print_packet: "jsonb",
  portal_preview_data_lifecycle: "jsonb",
  portal_record_staff_password_reset: "boolean",
  portal_record_staff_release_dismiss: "boolean",
  portal_record_staff_release_guide_open: "boolean",
  portal_remove_notification_recipient: "boolean",
  portal_run_data_lifecycle: "jsonb",
  portal_set_request_legal_hold: "boolean",
  portal_set_staff_tour: "boolean",
  portal_toggle_notification_recipient: "boolean",
  portal_update_recipient_label: "boolean",
  portal_update_request_status: "boolean",
};
export const AUDIT_RPC_SOURCES = {
  portal_acknowledge_staff_release: "staff",
  portal_add_notification_recipient: "staff",
  portal_add_request_note: "staff",
  portal_close_request: "staff",
  portal_complete_staff_onboarding: "staff",
  portal_create_staff_request: "staff",
  portal_delete_request_early: "staff",
  portal_apply_request_command: "staff",
  portal_execute_patient_command: "staff",
  portal_execute_billing_command: "staff",
  portal_execute_clinical_command: "staff",
  portal_save_scheduling_config: "staff",
  portal_save_scheduling_settings: "staff",
  portal_set_booking_interval: "staff",
  portal_execute_appointment_command: "staff",
  portal_log_call_outcome: "staff",
  portal_undo_call_outcome: "staff",
  portal_hide_staff_release: "staff",
  portal_open_staff_release: "staff",
  portal_prepare_new_request_print_packet: "staff",
  portal_record_staff_password_reset: "staff",
  portal_record_staff_release_dismiss: "staff",
  portal_record_staff_release_guide_open: "staff",
  portal_remove_notification_recipient: "staff",
  portal_run_data_lifecycle: "system",
  portal_set_request_legal_hold: "staff",
  portal_set_staff_tour: "staff",
  portal_toggle_notification_recipient: "staff",
  portal_update_recipient_label: "staff",
  portal_update_request_status: "staff",
};
/** The migrations the checks below rely on, oldest dependency first, and what each one brought. */
const REQUIRED_MIGRATIONS = {
  "20260906214913_patient_registry_and_request_links": "Patient registry and request-link",
  "20260906222923_scheduling_providers_and_appointments": "Provider availability and appointment",
  "20260906231144_patient_billing_ledger": "Patient billing ledger",
  "20260907000133_complete_request_worklists": "Complete request worklist",
  "20260907003004_optional_patient_clinical_records": "Optional patient clinical record",
  "20260907010143_coordinate_requests_and_appointments": "Coordinated request and appointment",
  "20260930203000_schedule_month_summary": "Schedule month summary",
  "20260930230000_card_booking_month_availability": "Card booking month availability",
  "20260714224219_close_portal_data_api_and_atomic_audits": "Phase C",
  "20260715023258_complete_staff_onboarding": "Onboarding",
  "20260715025435_serialize_password_reset_deactivation": "Password-reset lock",
  "20260716132839_retire_review_qr_registry_asset": "Review-QR retirement",
  "20260716151327_retire_software_registry": "Software-registry retirement",
  "20260720102654_add_portal_staff_tour": "Portal-tour",
  "20260725133049_harden_intake_rate_limits": "Intake rate-limit",
  "20260725170000_add_request_data_lifecycle": "Data-lifecycle",
  "20260727013641_add_atomic_call_outcome": "Call-outcome",
  "20260727070521_add_audit_provenance_and_recipient_label_update": "Audit-provenance",
  "20260728223000_add_patient_analytics_daily": "Analytics",
  "20260729095026_add_portal_release_briefing_state": "Portal release-state",
  "20260729105056_add_portal_release_engagement_telemetry": "Portal release-engagement",
  "20260729105736_fix_portal_release_guide_timestamp": "Portal release guide fix",
  "20260729172311_add_atomic_call_outcome_undo": "Call-outcome undo",
  "20260802005123_atomic_notification_recipient_mutations": "Recipient-mutations",
  "20260806120000_appointment_workflow_authority": "Appointment-workflow authority",
  "20260809214522_prepare_new_request_print_packet": "New-request print-packet",
  "20260809221925_repair_print_packet_coalesce": "Print-packet coalesce repair",
  "20260809222335_fix_print_packet_return_statement": "Print-packet return-statement fix",
  "20260817153511_create_staff_authored_requests": "Staff-request creation",
  "20260817164844_restrict_receipt_service_grant": "Receipt service-grant restriction",
  "20260822201152_queue_integrity_call_again_authority": "Queue-integrity call-again",
};

/** Both in name order, which is the order their queries return. */
const LIFECYCLE_COLUMNS = [
  "closed_at",
  "closure_disposition",
  "closure_provenance",
  "closure_reason",
  "follow_up_at",
  "legacy_review_required",
  "record_handoff_at",
  "retention_hold_at",
  "retention_hold_by",
  "retention_hold_reason",
  "version",
];
const REQUEST_CONSTRAINTS = [
  "requests_closure_disposition_valid",
  "requests_closure_reason_valid",
  "requests_email_length",
  "requests_name_length",
  "requests_phone_length",
  "requests_retention_hold_state_valid",
  "requests_status_valid",
  "requests_workflow_shape_valid",
];

/**
 * What each function body must do, read from its lowercased source: every `has` present, every
 * `lacks` absent. Rules run in this order.
 */
const FUNCTION_BODY_RULES = [
  {
    rpc: "portal_record_staff_password_reset",
    has: ["for update"],
    failure: "portal_record_staff_password_reset must serialize against deactivation",
  },
  {
    rpc: "portal_check_intake_rate_limit",
    has: ["on conflict"],
    failure: "portal_check_intake_rate_limit must claim buckets atomically",
  },
  {
    rpc: "portal_record_analytics_event",
    has: ["on conflict"],
    failure: "portal_record_analytics_event must upsert rollups atomically",
  },
  {
    rpc: "portal_prepare_new_request_print_packet",
    has: [
      "packet as materialized",
      "snapshot as materialized",
      "where request.status = 'new'",
      "order by packet.created_at asc, packet.id asc",
      "coalesce(",
      "into v_packet",
      "'row_count', snapshot.row_count",
      "'status_filter', 'new'",
    ],
    lacks: ["pg_catalog.coalesce("],
    failure:
      "portal_prepare_new_request_print_packet must materialize one ordered new set with built-in coalesce and a top-level statement for its result and audit count",
  },
  {
    rpc: "portal_log_call_outcome",
    has: [
      "for update",
      "request.call_outcome",
      "'booked'",
      "'scheduled_transferred'",
      "'reached_follow_up'",
      "'voicemail'",
      "'no_answer'",
      "'wont_schedule'",
      "'not_actionable'",
      "'lifecycle'",
      "'before'",
      "'after'",
      "'sequence'",
      "a call-again time is required",
      "p_follow_up_at is null",
    ],
    failure:
      "portal_log_call_outcome must lock the request, require dates for Contacted outcomes, audit once, preserve all seven outcomes, and snapshot lifecycle state",
  },
  {
    rpc: "portal_apply_request_command",
    has: [
      "for update",
      "p_expected_version",
      "idempotency_conflict",
      "request_command_receipts",
      "request_transitions",
      "interval '15 minutes'",
      "request.workflow_command",
      "record_contact_attempt",
      "record_contact_and_close",
      "contact_completed",
      "no_further_contact",
      "reopen_request",
      "set_call_again",
      "next_call_again_at is null",
      "v.follow_up_at is not null",
      "t.prior_snapshot",
      "migration_unconverted",
    ],
    failure:
      "portal_apply_request_command must serialize versions, require coherent call-again commands, restore stored snapshots, persist idempotency evidence, constrain undo, and audit each accepted workflow command",
  },
  {
    rpc: "portal_execute_request_command",
    has: [
      "for update",
      "request_command_receipts",
      "request_workflow_managed",
      "request_transition_id=p_transition_id",
      "portal_apply_request_command",
    ],
    failure:
      "The request command entry point must preserve replay and guard coordinated appointment changes",
  },
  {
    rpc: "portal_create_request_with_outbox",
    has: [
      "insert into public.requests",
      "insert into public.request_events",
      "insert into public.notification_outbox",
      "where active",
    ],
    failure:
      "portal_create_request_with_outbox must persist the request, creation evidence, and active-recipient outbox rows together",
  },
  {
    rpc: "portal_create_staff_request",
    has: [
      "pg_advisory_xact_lock",
      "staff_request_receipts",
      "extensions.digest",
      "insert into public.requests",
      "insert into public.request_events",
      "'request.create'",
      '\'{"origin":"staff"}\'',
    ],
    lacks: ["notification_outbox"],
    failure:
      "portal_create_staff_request must serialize idempotency, atomically create staff provenance, and omit outbox work",
  },
  {
    rpc: "portal_undo_call_outcome",
    has: [
      "for update",
      "'55000'",
      "'call_outcome_undo'",
      "'request.call_outcome_undo'",
      "is distinct from",
      "'restored_lifecycle'",
      /set status(?:=| = )'undone'/,
    ],
    failure:
      "portal_undo_call_outcome must lock, reject stale state, restore atomically, preserve history, and audit lifecycle-only metadata",
  },
  {
    rpc: "portal_update_recipient_label",
    has: ["for update", "recipients.label_update", "char_length", "btrim"],
    failure: "portal_update_recipient_label must lock, trim, cap, and audit the label change",
  },
  {
    rpc: "portal_add_notification_recipient",
    has: [
      "insert into public.notification_recipients",
      "recipients.add",
      "lower",
      "btrim",
      "char_length",
    ],
    failure:
      "portal_add_notification_recipient must normalize, bound, insert, and audit the recipient",
  },
  {
    rpc: "portal_toggle_notification_recipient",
    has: ["for update", "recipients.toggle", "'from'", "'to'"],
    failure: "portal_toggle_notification_recipient must lock, update, and audit the active state",
  },
  {
    rpc: "portal_remove_notification_recipient",
    has: ["for update", "delete from public.notification_recipients", "recipients.remove"],
    failure: "portal_remove_notification_recipient must lock, delete, and audit the recipient",
  },
  ...[
    "portal_open_staff_release",
    "portal_acknowledge_staff_release",
    "portal_hide_staff_release",
    "portal_record_staff_release_guide_open",
    "portal_record_staff_release_dismiss",
  ].map((rpc) => ({
    rpc,
    has: [
      "from public.staff_profiles",
      "and active",
      "and onboarded_at is not null",
      "for update",
      "portal_release_states",
      "release_id",
    ],
    failure: `${rpc} must authorize from a locked active onboarded staff profile and scope by release`,
  })),
  {
    rpc: "portal_open_staff_release",
    has: [
      "on conflict",
      "view_count = view_count + 1",
      "'staff.release_open'",
      "'staff.release_view'",
    ],
    failure:
      "portal_open_staff_release must atomically distinguish first-open from repeat-view telemetry",
  },
  {
    rpc: "portal_record_staff_release_guide_open",
    has: [
      "guide_open_count = guide_open_count + 1",
      "guide_opened_at = coalesce(guide_opened_at, v_event_at)",
      "'staff.release_guide_open'",
    ],
    failure:
      "portal_record_staff_release_guide_open must preserve the first event and atomically count every guide open",
  },
  {
    rpc: "portal_record_staff_release_dismiss",
    has: ["dismiss_count = dismiss_count + 1", "'staff.release_dismiss'"],
    failure: "portal_record_staff_release_dismiss must atomically count every dismiss",
  },
  {
    rpc: "portal_run_data_lifecycle",
    has: [
      "pg_advisory_xact_lock",
      "for update skip locked",
      "retention_hold_at is null",
      "request.retention_delete",
      "legacy_review_required",
      "status = 'booked'",
    ],
    failure:
      "portal_run_data_lifecycle must serialize runs, lock candidates, exclude holds, and audit deletion",
  },
  {
    rpc: "portal_run_data_lifecycle",
    has: ["for update of request", "private.portal_delete_expired_audits("],
    lacks: ["delete from public.audit_log"],
    failure:
      "portal_run_data_lifecycle must lock held requests and leave audit expiry to its definer",
  },
  ...["portal_preview_data_lifecycle", "portal_run_data_lifecycle"].map((rpc) => ({
    rpc,
    has: [
      "record_handoff_at <= p_now - interval '1 year'",
      "appointment_at <= p_now - interval '1 year'",
    ],
    failure:
      "Lifecycle preview and deletion must retain bookings until both confirmation and known appointment times are at least one year old",
  })),
];

const sqlList = (names) => names.map((name) => `'${name}'`).join(", ");

const columnQuery = (table, column, select = "data_type, is_nullable, column_default") => `
  select ${select}
  from information_schema.columns
  where table_schema = 'public' and table_name = '${table}' and column_name = '${column}';
`;
const constraintQuery = (table, constraint) => `
  select pg_catalog.pg_get_constraintdef(oid) as definition
  from pg_catalog.pg_constraint
  where conrelid = '${table}'::pg_catalog.regclass and conname = '${constraint}';
`;
/** One `<grantee>_<privilege>` column per privilege the role holds on the table row `c`. */
const tablePrivileges = (role, ...privileges) =>
  privileges
    .map(
      (privilege) =>
        `pg_catalog.has_table_privilege('${role}', c.oid, '${privilege.toUpperCase()}')
          as ${role.replace("_role", "")}_${privilege}`,
    )
    .join(", ");
const CRUD = ["select", "insert", "update", "delete"];
const privateTableQuery = (table) => `
  select c.relpersistence, c.relrowsecurity,
    ${tablePrivileges("anon", "select")},
    ${tablePrivileges("authenticated", "select")},
    ${tablePrivileges("service_role", ...CRUD)}
  from pg_catalog.pg_class as c
  join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
  where n.nspname = 'private' and c.relname = '${table}' and c.relkind = 'r';
`;

/** Every catalog read both targets make: one observational SELECT each. */
const CATALOG_QUERIES = {
  auditRetentionRole: `
    select r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,
      r.rolreplication,
      (select pg_catalog.count(*)::int from pg_catalog.pg_auth_members as m
        where m.member = r.oid) as member_of,
      pg_catalog.pg_has_role('anon', r.oid, 'MEMBER')
        or pg_catalog.pg_has_role('authenticated', r.oid, 'MEMBER')
        or pg_catalog.pg_has_role('service_role', r.oid, 'MEMBER')
        or pg_catalog.pg_has_role('authenticator', r.oid, 'MEMBER') as app_member,
      (select pg_catalog.string_agg(grant_row.name, ',' order by grant_row.name collate "C")
        from (select n.nspname || '.' || c.relname || ' ' || a.privilege_type as name
          from pg_catalog.pg_class as c
          join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
          cross join lateral pg_catalog.aclexplode(c.relacl) as a
          where a.grantee = r.oid) as grant_row) as table_grants,
      (select pg_catalog.string_agg(grant_row.name, ',' order by grant_row.name collate "C")
        from (select n.nspname || '.' || c.relname || '.' || at.attname || ' '
            || a.privilege_type as name
          from pg_catalog.pg_attribute as at
          join pg_catalog.pg_class as c on c.oid = at.attrelid
          join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
          cross join lateral pg_catalog.aclexplode(at.attacl) as a
          where a.grantee = r.oid) as grant_row) as column_grants,
      (select pg_catalog.string_agg(grant_row.name, ',' order by grant_row.name collate "C")
        from (select n.nspname || ' ' || a.privilege_type as name
          from pg_catalog.pg_namespace as n
          cross join lateral pg_catalog.aclexplode(n.nspacl) as a
          where a.grantee = r.oid) as grant_row) as schema_grants,
      (select pg_catalog.count(*)::int from pg_catalog.pg_class as c
        where c.relowner = r.oid) as relations_owned
    from pg_catalog.pg_roles as r
    where r.rolname = 'audit_retention';
  `,
  auditExpiryFunction: `
    select
      p.prosecdef,
      p.proowner::pg_catalog.regrole::text as owner,
      pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_arguments,
      pg_catalog.pg_get_function_result(p.oid) as result_type,
      pg_catalog.pg_get_functiondef(p.oid) as definition,
      coalesce(pg_catalog.array_to_string(p.proconfig, ','), '') as config,
      p.proacl is null or exists (
        select 1 from pg_catalog.aclexplode(p.proacl) as a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'
      ) as public_execute,
      pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
      pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
      pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'portal_delete_expired_audits';
  `,
  migration: `
    select version, name
    from supabase_migrations.schema_migrations
    order by version;
  `,
  onboardingColumn: columnQuery("staff_profiles", "onboarded_at"),
  retiredTourColumn: columnQuery("staff_profiles", "portal_tour_dismissed_at", "column_name"),
  staffTourColumn: `
    select column_name, data_type, is_nullable
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'staff_tours'
    order by ordinal_position;
  `,
  staffTourConstraint: `
    select conname, pg_catalog.pg_get_constraintdef(oid) as definition
    from pg_catalog.pg_constraint
    where conrelid = 'public.staff_tours'::pg_catalog.regclass
    order by conname;
  `,
  staffTourAcl: `
    select
      c.relrowsecurity,
      ${tablePrivileges("anon", "select")},
      ${tablePrivileges("authenticated", "select", "insert")},
      ${tablePrivileges("service_role", "select", "insert")}
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'staff_tours' and c.relkind = 'r';
  `,
  requestLocationColumn: columnQuery("scheduling_locations", "request_location"),
  portalReleaseColumn: `
    select column_name, data_type, is_nullable, column_default
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'portal_release_states'
    order by ordinal_position;
  `,
  portalReleaseConstraint: `
    select conname, contype, pg_catalog.pg_get_constraintdef(oid) as definition
    from pg_catalog.pg_constraint
    where conrelid = 'public.portal_release_states'::pg_catalog.regclass
    order by conname;
  `,
  table: `
    select table_name
    from information_schema.tables
    where table_schema = 'public'
      and table_name in (${sqlList(TABLES)})
    order by table_name;
  `,
  retiredTable: `
    select table_name
    from information_schema.tables
    where table_schema = 'public'
      and table_name in (${sqlList(RETIRED_TABLES)});
  `,
  requestLifecycleColumn: `
    select column_name, data_type, is_nullable, column_default
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'requests'
      and column_name in (${sqlList(LIFECYCLE_COLUMNS)})
    order by column_name;
  `,
  auditProvenanceColumn: `
    select column_name, data_type, is_nullable, column_default
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'audit_log'
      and column_name in ('source', 'correlation_id')
    order by column_name;
  `,
  auditSourceConstraint: constraintQuery("public.audit_log", "audit_log_source_valid"),
  requestConstraint: `
    select conname, pg_catalog.pg_get_constraintdef(oid) as definition
    from pg_catalog.pg_constraint
    where conrelid = 'public.requests'::pg_catalog.regclass
      and conname in (${sqlList(REQUEST_CONSTRAINTS)})
    order by conname;
  `,
  transitionEvidence: `
    select
      c.column_name,
      c.data_type,
      c.is_nullable,
      c.column_default,
      constraint_check.definition,
      constraint_check.convalidated
    from information_schema.columns as c
    left join lateral (
      select
        pg_catalog.pg_get_constraintdef(pc.oid) as definition,
        pc.convalidated
      from pg_catalog.pg_constraint as pc
      where pc.conrelid = 'public.request_transitions'::pg_catalog.regclass
        and pc.conname = 'request_transitions_call_again_at_valid'
    ) as constraint_check on true
    where c.table_schema = 'public'
      and c.table_name = 'request_transitions'
      and c.column_name = 'call_again_at';
  `,
  transitionCommand: constraintQuery(
    "public.request_transitions",
    "request_transitions_command_check",
  ),
  intakeLimit: privateTableQuery("intake_rate_limits"),
  analyticsDaily: privateTableQuery("analytics_daily"),
  analyticsEventConstraint: constraintQuery(
    "private.analytics_daily",
    "analytics_daily_event_valid",
  ),
  missingRls: `
    select relname
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and ((c.relkind = 'r' and not c.relrowsecurity)
        or (c.relkind = 'v'
          and not coalesce(c.reloptions @> array['security_invoker=true'], false)))
    order by relname;
  `,
  policy: `
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in (${sqlList(TABLES)})
    order by policyname;
  `,
  privilege: `
    select
      c.relname as table_name,
      ${tablePrivileges("anon", ...CRUD)},
      ${tablePrivileges("authenticated", ...CRUD)},
      pg_catalog.has_any_column_privilege('anon', c.oid, 'SELECT') as anon_column_select,
      pg_catalog.has_any_column_privilege('authenticated', c.oid, 'SELECT')
        as authenticated_column_select,
      ${tablePrivileges("service_role", ...CRUD, "truncate")}
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in (${sqlList(TABLES)})
    order by c.relname;
  `,
  appointmentConstraints: `select conname, contype, pg_get_constraintdef(oid) as definition
    from pg_constraint where conrelid = 'public.appointments'::regclass;`,
  ownershipTriggers: `select pg_get_triggerdef(oid) as definition from pg_trigger
    where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_preserve_patient' and tgenabled <> 'D';`,
  coordinationTriggers: `select tgname,tgdeferrable,tginitdeferred,pg_get_triggerdef(oid) as definition from pg_trigger
    where tgname in ('requests_appointment_consistent','appointments_request_consistent')
    and tgrelid in ('public.requests'::regclass,'public.appointments'::regclass) and tgenabled<>'D';`,
  billingConstraints: `select contype, pg_get_constraintdef(oid) as definition
    from pg_constraint where conrelid = 'public.patient_billing_entries'::regclass;`,
  clinicalConstraints: `select contype, pg_get_constraintdef(oid) as definition
    from pg_constraint where conrelid = 'public.patient_clinical_records'::regclass;`,
  clinicalTriggers: `select pg_get_triggerdef(oid) as definition from pg_trigger
    where tgrelid = 'public.patient_clinical_records'::regclass
    and tgname = 'patient_clinical_records_preserve' and tgenabled <> 'D';`,
  rpc: `
    select
      p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_arguments,
      pg_catalog.pg_get_function_result(p.oid) as result_type,
      pg_catalog.pg_get_functiondef(p.oid) as definition,
      p.prosecdef,
      coalesce(pg_catalog.array_to_string(p.proconfig, ','), '') as config,
      pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
      pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
      pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (${sqlList(RPCS)})
    order by p.proname;
  `,
  retiredRpc: `
    select
      p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_arguments
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (${sqlList(RETIRED_RPC_SIGNATURES.map(({ name }) => name))});
  `,
};

/** Behavior only a fictional Preview Branch can prove, because proving it signs in or writes. */
const PREVIEW_ONLY_CHECKS = {
  signIn: "seed admin sign-in",
  dataApiDenial: `authenticated Data API denial across ${TABLES.length} portal tables`,
  auditRollback: "forced audit failure rolled back call-outcome request and event state",
  staffRequest:
    "staff request creation: one request, event and audit, exact replay, conflicting reuse rejected",
};

const TARGETS = new Set(["branch", "prod"]);
const USAGE = "Usage: node scripts/verify-schema.mjs --target branch|prod";
const PROJECT_REF = /^[a-z0-9]{20}$/;
/* No quote or backslash can pass, so an address that matches is safe inside a SQL literal. */
const ADMIN_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+$/;
const PRODUCTION_REF_NAMES = ["SUPABASE_PROD_PROJECT_REF", "SUPABASE_PROJECT_REF_PROD"];
const PRODUCTION_URL_NAMES = ["SUPABASE_PROD_URL", "SUPABASE_URL_PROD"];

function parseTarget(args) {
  let targets;
  try {
    targets = parseArgs({ args, options: { target: { type: "string", multiple: true } } }).values
      .target;
  } catch {
    throw new Error(USAGE);
  }
  if (targets?.length !== 1 || !TARGETS.has(targets[0])) {
    throw new Error(USAGE);
  }

  return targets[0];
}

function requireEnv(...names) {
  const name = names.find((candidate) => process.env[candidate]);
  assert(name, `Missing required environment variable: ${names.join(" or ")}`);
  return process.env[name];
}

/** Reads a project reference and refuses aliases that name different projects. */
function requireProjectRef(...names) {
  const ref = requireEnv(...names);
  assert(
    names.every((name) => !process.env[name] || process.env[name] === ref),
    `Conflicting target configuration: ${names.join(" and ")} name different projects`,
  );
  assert(PROJECT_REF.test(ref), `Invalid project reference in ${names.join(" or ")}`);
  return ref;
}

/** Refuses a project URL, under any of its names, that does not belong to `ref`. */
function assertProjectUrls(ref, ...names) {
  for (const name of names) {
    const value = process.env[name];
    assert(
      !value || (URL.canParse(value) && new URL(value).origin === `https://${ref}.supabase.co`),
      `Conflicting target configuration: ${name} does not belong to its configured project`,
    );
  }
}

/**
 * The gate in front of everything that signs in or writes: a marked Preview Branch whose URL
 * matches its reference, and whose reference is not Production's.
 */
function assertPreviewTarget({ ref, url }) {
  const productionRef = requireProjectRef(...PRODUCTION_REF_NAMES);
  assertProjectUrls(productionRef, ...PRODUCTION_URL_NAMES);
  assert(
    process.env.SUPABASE_PREVIEW_BRANCH === "1" &&
      PROJECT_REF.test(ref) &&
      ref !== productionRef &&
      URL.canParse(url) &&
      new URL(url).origin === `https://${ref}.supabase.co`,
    "Preview Branch verification refused a non-branch or Production target",
  );
}

function previewConfig() {
  const ref = requireProjectRef("SUPABASE_BRANCH_PROJECT_REF", "SUPABASE_PROJECT_REF");
  const url = requireEnv("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL");
  assertPreviewTarget({ ref, url });
  assertProjectUrls(ref, "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL");
  return {
    ref,
    url,
    anonKey: requireEnv(
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_ANON_KEY",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ),
    serviceKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"),
    email: requireEnv("PORTAL_SEED_ADMIN_EMAIL").trim().toLowerCase(),
    password: requireEnv("PORTAL_SEED_ADMIN_PASSWORD"),
  };
}

function productionConfig() {
  assert(
    ["", "0", "false"].includes(process.env.SUPABASE_PREVIEW_BRANCH ?? ""),
    "Production verification refused a Preview Branch environment: run it with SUPABASE_PREVIEW_BRANCH=0",
  );
  const ref = requireProjectRef(...PRODUCTION_REF_NAMES);
  assert(
    ref !== process.env.SUPABASE_BRANCH_PROJECT_REF,
    "Conflicting target configuration: the Production and Preview Branch references are the same",
  );
  assertProjectUrls(ref, ...PRODUCTION_URL_NAMES);
  const email = requireEnv("PORTAL_PROD_ADMIN_EMAIL").trim().toLowerCase();
  assert(ADMIN_EMAIL.test(email), "PORTAL_PROD_ADMIN_EMAIL is not a plain email address");
  return { ref, accessToken: requireEnv("SUPABASE_ACCESS_TOKEN"), email };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function parseResponse(response) {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function readResponse(response, operation) {
  const payload = await parseResponse(response);

  if (!response.ok) {
    const message = providerErrorMessage(payload);
    throw new Error(`${operation} failed (${response.status})${message ? `: ${message}` : ""}`);
  }

  return payload;
}

/**
 * Runs one query against Production as `supabase_read_only_user`: `pg_read_all_data`, no write
 * grants, and transactions that start read-only. The sibling `/database/query` endpoint runs as
 * the database owner and must not be used here.
 */
async function queryProductionReadOnly({ accessToken, ref, query }) {
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/database/query/read-only`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    },
  );
  const payload = await readResponse(response, "Database verification query");

  if (Array.isArray(payload)) {
    return payload;
  }

  if (Array.isArray(payload?.result)) {
    return payload.result;
  }

  if (Array.isArray(payload?.data)) {
    return payload.data;
  }

  throw new Error("Database verification query returned an unexpected shape");
}

function serviceHeaders(serviceKey) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
}

async function selectRows({ url, serviceKey, table, query }) {
  const response = await fetch(`${url}/rest/v1/${table}?${query}`, {
    headers: serviceHeaders(serviceKey),
  });
  const payload = await readResponse(response, `Read ${table}`);

  if (!Array.isArray(payload)) {
    throw new Error(`Read ${table} returned an unexpected shape`);
  }

  return payload;
}

async function deleteRows({ url, serviceKey, table, query }) {
  const response = await fetch(`${url}/rest/v1/${table}?${query}`, {
    method: "DELETE",
    headers: serviceHeaders(serviceKey),
  });
  await readResponse(response, `Delete ${table}`);
}

async function callServiceRpc({ url, serviceKey, name, body }) {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      ...serviceHeaders(serviceKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { response, payload: await parseResponse(response) };
}

async function assertStaffRequestCreation({ url, serviceKey, ref, queryDatabase }) {
  assertPreviewTarget({ ref, url });
  const actorEmail = `verify-staff-request-${Date.now()}@example.test`;
  const idempotencyKey = crypto.randomUUID();
  const payload = {
    name: "TEST Staff Request",
    phone: "813-555-0199",
    email: "test.staff.request@example.test",
    location: "tampa",
    preferred_time: "morning",
    message: "TEST fictional schema verification request",
  };
  const create = (request) =>
    callServiceRpc({
      url,
      serviceKey,
      name: "portal_create_staff_request",
      body: { p_actor_email: actorEmail, p_idempotency_key: idempotencyKey, p_request: request },
    });
  let requestId = null;

  try {
    const first = await create(payload);
    const createdRequestId = uuidSchema.safeParse(first.payload);
    assert(first.response.ok && createdRequestId.success, "Staff request creation failed");
    requestId = createdRequestId.data;

    async function readEffects() {
      const encodedId = encodeURIComponent(requestId);
      const select = (table, query) => selectRows({ url, serviceKey, table, query });
      const [requests, events, audits, outbox] = await Promise.all([
        select("requests", `select=id,status,locale,source_path&id=eq.${encodedId}`),
        select("request_events", `select=id,type,status,meta&request_id=eq.${encodedId}`),
        select(
          "audit_log",
          `select=id,actor_email,action,entity,entity_id,source,detail&entity_id=eq.${encodedId}`,
        ),
        select("notification_outbox", `select=id&request_id=eq.${encodedId}`),
      ]);
      return { requests, events, audits, outbox };
    }

    function assertEffects(effects) {
      assert(
        effects.requests.length === 1 &&
          holds(effects.requests[0], {
            status: "new",
            locale: "en",
            source_path: "/admin/requests/new",
          }),
        "Staff request row has incorrect state or provenance",
      );
      assert(
        effects.events.length === 1 &&
          effects.events[0].type === "created" &&
          effects.events[0].status === "recorded" &&
          JSON.stringify(effects.events[0].meta) === '{"origin":"staff"}',
        "Staff request must have exactly one staff-origin created event",
      );
      assert(
        effects.audits.length === 1 &&
          effects.audits[0].actor_email === actorEmail &&
          effects.audits[0].action === "request.create" &&
          effects.audits[0].entity === "requests" &&
          effects.audits[0].source === "staff" &&
          JSON.stringify(effects.audits[0].detail) === '{"origin":"staff"}',
        "Staff request must have exactly one PHI-free creation audit",
      );
      assert(effects.outbox.length === 0, "Staff request unexpectedly created notification work");
    }

    const initialEffects = await readEffects();
    assertEffects(initialEffects);

    const replay = await create(payload);
    assert(
      replay.response.ok && replay.payload === requestId,
      "Exact staff request replay did not return the original request",
    );
    assertEffects(await readEffects());

    const conflict = await create({ ...payload, location: "lutz" });
    assert(
      !conflict.response.ok && providerErrorCode(conflict.payload) === "23505",
      "Changed-payload idempotency reuse was not rejected",
    );
    assertEffects(await readEffects());
  } finally {
    if (requestId !== null) {
      /* The service role may only read and append to audit_log, so the creation audit goes
         through the database owner. The id is checked as a uuid before it enters the SQL. */
      assert(uuidSchema.safeParse(requestId).success, "Staff request id is not a uuid");
      await Promise.all([
        queryDatabase(`
          delete from public.audit_log
          where entity_id = '${requestId}' and action = 'request.create'
          returning id;
        `),
        deleteRows({
          url,
          serviceKey,
          table: "requests",
          query: `id=eq.${encodeURIComponent(requestId)}`,
        }),
      ]);
    }
  }
}

async function assertSelectDeniedAsUser({ url, anonKey, accessToken, table, query }) {
  const response = await fetch(`${url}/rest/v1/${table}?${query}`, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const payload = await parseResponse(response);

  assert(!response.ok, `Authenticated read of ${table} unexpectedly succeeded`);
  const code = providerErrorCode(payload);
  assert(
    code === "42501",
    `Authenticated read of ${table} failed unexpectedly (${response.status}${code ? `/${code}` : ""})`,
  );
}

async function assertAtomicAuditRollback({ ref, url, serviceKey }) {
  assertPreviewTarget({ ref, url });
  const marker = `verify-branch-${Date.now()}@example.test`;
  const createResponse = await fetch(`${url}/rest/v1/requests`, {
    method: "POST",
    headers: {
      ...serviceHeaders(serviceKey),
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify({
      name: "Schema verifier",
      phone: "8135550100",
      email: marker,
      location: "any",
      preferred_time: "any",
      message: null,
      locale: "en",
      source_path: "/schema-verifier",
      status: "new",
    }),
  });
  const created = await readResponse(createResponse, "Create rollback-check request");
  const requestId = Array.isArray(created) ? created[0]?.id : null;
  assert(requestId, "Rollback-check request was not created");

  try {
    const { response, payload } = await callServiceRpc({
      url,
      serviceKey,
      name: "portal_log_call_outcome",
      body: {
        p_actor_email: "",
        p_request_id: requestId,
        p_outcome: "voicemail",
        p_note: "TEST forced audit rollback",
        p_follow_up_at: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    const code = providerErrorCode(payload);
    assert(
      !response.ok && code === "23514",
      `Forced audit failure was unexpected (${response.status}${code ? `/${code}` : ""})`,
    );

    const rows = await selectRows({
      url,
      serviceKey,
      table: "requests",
      query: `select=id,status,follow_up_at,closure_disposition&id=eq.${encodeURIComponent(requestId)}`,
    });
    assert(
      rows.length === 1 &&
        rows[0].status === "new" &&
        rows[0].follow_up_at === null &&
        rows[0].closure_disposition === null,
      "Call-outcome request state survived a forced audit failure",
    );
    const events = await selectRows({
      url,
      serviceKey,
      table: "request_events",
      query: `select=id&request_id=eq.${encodeURIComponent(requestId)}`,
    });
    assert(events.length === 0, "Call-outcome events survived a forced audit failure");
  } finally {
    const response = await fetch(`${url}/rest/v1/requests?id=eq.${encodeURIComponent(requestId)}`, {
      method: "DELETE",
      headers: serviceHeaders(serviceKey),
    });
    await readResponse(response, "Delete rollback-check request");
  }
}

async function signIn({ ref, url, anonKey, email, password }) {
  assertPreviewTarget({ ref, url });
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });
  const payload = await readResponse(response, "Seed admin password sign-in");

  assert(payload?.access_token, "Seed admin sign-in returned no access token");
  assert(payload?.user?.id, "Seed admin sign-in returned no user");
  return {
    accessToken: payload.access_token,
    user: payload.user,
  };
}

/**
 * Audit rows expire through one definer function owned by `audit_retention`, which can read the
 * columns the expiry rule needs, add a row and delete one. Nothing the app signs in as may act
 * as it, and it may not change, truncate or own anything else.
 */
async function verifyAuditExpiry(read) {
  const roleRows = await read("auditRetentionRole");
  assert(roleRows.length === 1, "The audit_retention role is missing");
  const [role] = roleRows;
  assert(
    holds(role, {
      rolcanlogin: false,
      rolsuper: false,
      rolbypassrls: true,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      member_of: 0,
      app_member: false,
      relations_owned: 0,
    }),
    "audit_retention must be a NOLOGIN, row-security-bypassing role no app role can act as",
  );
  assert(
    role.table_grants === "public.audit_log DELETE,public.audit_log INSERT" &&
      role.column_grants ===
        "public.audit_log.at SELECT,public.audit_log.entity SELECT," +
          "public.audit_log.entity_id SELECT,public.requests.id SELECT," +
          "public.requests.retention_hold_at SELECT" &&
      role.schema_grants === "public USAGE",
    `audit_retention holds other privileges: ${role.table_grants}; ${role.column_grants}; ${role.schema_grants}`,
  );

  const functionRows = await read("auditExpiryFunction");
  assert(functionRows.length === 1, "private.portal_delete_expired_audits is missing");
  const [expiry] = functionRows;
  assert(
    expiry.prosecdef === true &&
      expiry.owner === "audit_retention" &&
      expiry.identity_arguments ===
        "p_actor_email text, p_now timestamp with time zone, p_correlation_id uuid" &&
      expiry.result_type === "integer" &&
      expiry.config.split(",").includes('search_path=""'),
    "private.portal_delete_expired_audits must be an audit_retention definer with an empty search_path",
  );
  assert(
    !expiry.public_execute &&
      !expiry.anon_execute &&
      !expiry.authenticated_execute &&
      expiry.service_execute,
    "private.portal_delete_expired_audits must be executable by service_role alone",
  );
  const definition = expiry.definition.toLowerCase();
  const count = (pattern) => definition.match(pattern)?.length ?? 0;
  assert(
    definition.includes("statement_timestamp") &&
      definition.includes("row_security_active('public.audit_log')") &&
      definition.includes("row_security_active('public.requests')") &&
      definition.includes("audit.at <= p_now - interval '6 years'") &&
      definition.includes("retention_hold_at is not null") &&
      definition.includes("'audit.retention_delete'") &&
      count(/insert into public\.audit_log/g) === 1 &&
      count(/\bsource\s*,/g) === 1 &&
      count(/\bcorrelation_id\s*,/g) === 1 &&
      count(/'system'/g) >= 1,
    "private.portal_delete_expired_audits must check its clock and row security, keep held requests' history, and record the expiry as system",
  );
}

/** Whether `row` exists and holds every expected value. */
function holds(row, expected) {
  return (
    row !== undefined && Object.entries(expected).every(([field, value]) => row[field] === value)
  );
}

const TIMESTAMP = "timestamp with time zone";
const NULLABLE = { is_nullable: "YES", column_default: null };

const columnNamed = (rows, name) => rows.find((row) => row.column_name === name);

function appearsIn(text, pattern) {
  return pattern instanceof RegExp ? pattern.test(text) : text.includes(pattern);
}

function sameValues(actual, expected) {
  return (
    actual.length === expected.length && actual.every((value, index) => value === expected[index])
  );
}

/**
 * Proves the read-only boundary before relying on it: the endpoint must have opened a read-only
 * transaction as the read-only role.
 */
async function assertReadOnlySession({ accessToken, ref }) {
  const [session] = await queryProductionReadOnly({
    accessToken,
    ref,
    query: `
      select
        current_user::text as role_name,
        pg_catalog.current_setting('transaction_read_only') as read_only;
    `,
  });
  assert(
    session?.role_name === "supabase_read_only_user" && session.read_only === "on",
    "Production verification requires a read-only supabase_read_only_user session",
  );
}

/** A rendered foreign key names `public.` only when the session does not search that schema. */
function referencesTable(definition, target) {
  return definition.replace("REFERENCES public.", "REFERENCES ").includes(`REFERENCES ${target}`);
}

/**
 * Sends every catalog query at once down the Preview Branch connection. Each check still waits for its
 * own rows, in order, so a missing migration is reported before a later query that needs it fails.
 */
function readAhead(queryDatabase) {
  const pending = new Map(
    Object.entries(CATALOG_QUERIES).map(([name, query]) => {
      const rows = queryDatabase(query);
      /* The check that awaits these rows reports the failure, unless an earlier one stops the run. */
      rows.catch(() => {});
      return [name, rows];
    }),
  );
  return (name) => pending.get(name);
}

/** The checks both targets run. They only read, through the `read` the target supplies. */
async function verifyCatalog(target, read) {
  const migrationRows = await read("migration");
  const applied = new Set(migrationRows.map((row) => `${row.version}_${row.name}`));
  for (const [migration, brought] of Object.entries(REQUIRED_MIGRATIONS)) {
    assert(applied.has(migration), `${brought} migration ${migration} is not applied`);
  }

  const onboardingColumnRows = await read("onboardingColumn");
  assert(
    onboardingColumnRows.length === 1 &&
      holds(onboardingColumnRows[0], { data_type: TIMESTAMP, ...NULLABLE }),
    "staff_profiles.onboarded_at must be nullable timestamptz with no default",
  );

  const retiredTourColumnRows = await read("retiredTourColumn");
  assert(
    retiredTourColumnRows.length === 0,
    "staff_profiles.portal_tour_dismissed_at is retired; staff_tours holds tour state",
  );

  const staffTourColumnRows = await read("staffTourColumn");
  const staffTourConstraintRows = await read("staffTourConstraint");
  const staffTourAclRows = await read("staffTourAcl");
  const staffTourConstraint = (name) =>
    staffTourConstraintRows.find((row) => row.conname === name)?.definition?.toLowerCase() ?? "";
  assert(
    sameValues(
      staffTourColumnRows.map((row) => row.column_name),
      ["staff_user_id", "tour", "status", "recorded_at"],
    ) &&
      staffTourColumnRows.every((row) => row.is_nullable === "NO") &&
      Object.entries({
        staff_tours_pkey: ["staff_user_id, tour"],
        staff_tours_staff_user_id_fkey: ["on delete cascade"],
        staff_tours_tour_valid: ["'front_desk'", "'admin'"],
        staff_tours_status_valid: ["'pending'", "'finished'", "'skipped'"],
      }).every(([name, tokens]) =>
        tokens.every((token) => staffTourConstraint(name).includes(token)),
      ) &&
      staffTourAclRows.length === 1 &&
      holds(staffTourAclRows[0], {
        relrowsecurity: true,
        anon_select: false,
        authenticated_select: false,
        authenticated_insert: false,
        service_select: true,
        service_insert: true,
      }),
    "staff_tours must key one front desk or admin tour record per staff account, cascade with the profile, and stay service-role-only",
  );

  const requestLocationColumnRows = await read("requestLocationColumn");
  assert(
    requestLocationColumnRows.length === 1 &&
      holds(requestLocationColumnRows[0], { data_type: "text", ...NULLABLE }),
    "scheduling_locations.request_location must be nullable text with no default",
  );

  const portalReleaseColumnRows = await read("portalReleaseColumn");
  assert(
    sameValues(
      portalReleaseColumnRows.map((row) => row.column_name),
      [
        "staff_user_id",
        "release_id",
        "first_opened_at",
        "acknowledged_at",
        "hidden_at",
        "last_viewed_at",
        "view_count",
        "guide_opened_at",
        "last_guide_opened_at",
        "guide_open_count",
        "last_dismissed_at",
        "dismiss_count",
      ],
    ) &&
      Object.entries({
        staff_user_id: { data_type: "uuid" },
        release_id: { data_type: "text" },
        first_opened_at: { is_nullable: "NO" },
        acknowledged_at: { is_nullable: "YES" },
        hidden_at: { is_nullable: "YES" },
        last_viewed_at: { is_nullable: "NO" },
      }).every(([name, expected]) => holds(columnNamed(portalReleaseColumnRows, name), expected)) &&
      portalReleaseColumnRows
        .filter((row) => row.column_name.endsWith("_at"))
        .every((row) => row.data_type === TIMESTAMP) &&
      portalReleaseColumnRows
        .filter((row) => row.column_name.endsWith("_count"))
        .every(
          (row) =>
            holds(row, { data_type: "integer", is_nullable: "NO" }) && row.column_default !== null,
        ),
    "portal_release_states must contain the per-staff release state and bounded engagement telemetry",
  );

  const portalReleaseConstraintRows = await read("portalReleaseConstraint");
  assert(
    [
      ["pkey", ["p", 112], ["staff_user_id, release_id"]],
      ["release_id_valid", ["c", 99], ["btrim", "80"]],
      ["view_count_valid", ["c", 99], ["2147483647"]],
      ["view_timestamps_valid", ["c", 99], ["last_viewed_at"]],
      ["guide_engagement_valid", ["c", 99], ["guide_open_count"]],
      ["dismiss_engagement_valid", ["c", 99], ["dismiss_count"]],
    ].every(([name, types, tokens]) => {
      const constraint = portalReleaseConstraintRows.find(
        (row) => row.conname === `portal_release_states_${name}`,
      );
      return (
        types.includes(constraint?.contype) &&
        tokens.every((token) => constraint.definition.includes(token))
      );
    }),
    "portal_release_states must use the staff/release key and enforce bounded, timestamp-consistent engagement telemetry",
  );

  const tableRows = await read("table");
  const actualTables = tableRows.map((row) => row.table_name).sort();
  assert(
    sameValues(actualTables, TABLES),
    `Schema table mismatch: expected ${TABLES.join(", ")}, received ${actualTables.join(", ")}`,
  );

  const retiredTableRows = await read("retiredTable");
  assert(
    retiredTableRows.length === 0,
    `Retired portal tables still exist: ${retiredTableRows.map((row) => row.table_name).join(", ")}`,
  );

  const requestLifecycleColumnRows = await read("requestLifecycleColumn");
  /* Columns the table fills in for itself; the rest stay null until a workflow step sets them. */
  const filledLifecycleColumns = { legacy_review_required: "boolean", version: "bigint" };
  assert(
    sameValues(
      requestLifecycleColumnRows.map((row) => row.column_name),
      LIFECYCLE_COLUMNS,
    ) &&
      requestLifecycleColumnRows.every((row) => {
        const filledType = filledLifecycleColumns[row.column_name];
        return filledType === undefined
          ? holds(row, NULLABLE)
          : holds(row, { data_type: filledType, is_nullable: "NO" }) && row.column_default !== null;
      }),
    "Appointment-workflow columns are missing or do not preserve the required nullable/default contract",
  );

  const auditProvenanceColumnRows = await read("auditProvenanceColumn");
  assert(
    sameValues(
      auditProvenanceColumnRows.map((row) => row.column_name),
      ["correlation_id", "source"],
    ) &&
      holds(auditProvenanceColumnRows[0], { data_type: "uuid", ...NULLABLE }) &&
      holds(auditProvenanceColumnRows[1], { data_type: "text", ...NULLABLE }),
    "Audit provenance columns must be nullable uuid/text with no defaults",
  );

  const auditSourceConstraintRows = await read("auditSourceConstraint");
  const auditSourceConstraint = auditSourceConstraintRows[0]?.definition?.toLowerCase() ?? "";
  assert(
    auditSourceConstraintRows.length === 1 &&
      auditSourceConstraint.includes("'staff'") &&
      auditSourceConstraint.includes("'system'") &&
      auditSourceConstraint.includes("'acceptance'"),
    "audit_log.source must allow only staff, system, acceptance, or null",
  );

  const requestConstraintRows = await read("requestConstraint");
  const requestConstraint = (name) =>
    requestConstraintRows.find((row) => row.conname === name)?.definition?.toLowerCase() ?? "";
  const requestStatusConstraint = requestConstraint("requests_status_valid");
  const workflowConstraint = requestConstraint("requests_workflow_shape_valid");
  assert(
    sameValues(
      requestConstraintRows.map((row) => row.conname),
      REQUEST_CONSTRAINTS,
    ) &&
      requestStatusConstraint.includes("'booked'") &&
      !requestStatusConstraint.includes("'scheduled'") &&
      workflowConstraint.includes("legacy_review_required") &&
      workflowConstraint.includes("closure_reason"),
    `Request constraints mismatch: ${requestConstraintRows.map((row) => row.conname).join(", ")}`,
  );

  const transitionEvidenceRows = await read("transitionEvidence");
  const transitionEvidence = transitionEvidenceRows[0];
  const transitionEvidenceConstraint = transitionEvidence?.definition?.toLowerCase() ?? "";
  assert(
    transitionEvidenceRows.length === 1 &&
      holds(transitionEvidence, { data_type: TIMESTAMP, ...NULLABLE, convalidated: false }) &&
      transitionEvidenceConstraint.includes("reopen_request") &&
      transitionEvidenceConstraint.includes("set_call_again") &&
      transitionEvidenceConstraint.includes("call_again_at is not null"),
    "request_transitions must enforce new call-again evidence without rewriting truthful legacy transitions",
  );

  const transitionCommandRows = await read("transitionCommand");
  assert(
    transitionCommandRows.length === 1 &&
      transitionCommandRows[0].definition.toLowerCase().includes("set_call_again") &&
      transitionCommandRows[0].definition.toLowerCase().includes("record_contact_and_close"),
    "request_transitions command vocabulary must include call-again repair and contact completion",
  );

  for (const [query, table] of [
    ["intakeLimit", "intake_rate_limits"],
    ["analyticsDaily", "analytics_daily"],
  ]) {
    const rows = await read(query);
    assert(
      rows.length === 1 &&
        ["p", 112].includes(rows[0].relpersistence) &&
        holds(rows[0], {
          relrowsecurity: true,
          anon_select: false,
          authenticated_select: false,
          service_select: true,
          service_insert: true,
          service_update: true,
          service_delete: true,
        }),
      `private.${table} must be persistent, RLS-enabled, and service-role-only`,
    );
  }

  const analyticsEventConstraintRows = await read("analyticsEventConstraint");
  const analyticsEventConstraint = analyticsEventConstraintRows[0]?.definition?.toLowerCase() ?? "";
  assert(
    analyticsEventConstraintRows.length === 1 &&
      analyticsEventConstraint.includes("'page_view'") &&
      analyticsEventConstraint.includes("'form_throttled'") &&
      analyticsEventConstraint.includes("'cta_tap_hushforms'") &&
      analyticsEventConstraint.includes("'chooser_kept_current'") &&
      analyticsEventConstraint.includes("'doc_request_by_text'"),
    "analytics_daily.event must include the frozen patient telemetry vocabulary",
  );

  const missingRlsRows = await read("missingRls");
  assert(
    missingRlsRows.length === 0,
    `Public tables without RLS, or views that bypass it: ${missingRlsRows.map((row) => row.relname).join(", ")}`,
  );

  const policyRows = await read("policy");
  const actualPolicies = policyRows.map((row) => row.policyname).sort();
  assert(
    sameValues(actualPolicies, POLICIES),
    `RLS policy mismatch: expected ${POLICIES.join(", ")}, received ${actualPolicies.join(", ")}`,
  );

  const privilegeRows = await read("privilege");
  assert(
    privilegeRows.length === TABLES.length,
    `Expected privilege rows for ${TABLES.length} tables, received ${privilegeRows.length}`,
  );
  for (const row of privilegeRows) {
    assert(
      !row.anon_select && !row.anon_insert && !row.anon_update && !row.anon_delete,
      `The anon role has portal table access on ${row.table_name}`,
    );
    assert(
      !row.authenticated_select &&
        !row.authenticated_insert &&
        !row.authenticated_update &&
        !row.authenticated_delete,
      `The authenticated role has portal table access on ${row.table_name}`,
    );
    assert(
      row.anon_column_select === false && row.authenticated_column_select === false,
      `A public API role can read columns of ${row.table_name}`,
    );
    if (
      [
        "audit_log",
        "staff_request_receipts",
        "patient_command_receipts",
        "patient_billing_entries",
        "patient_billing_receipts",
        "patient_clinical_revisions",
        "clinical_command_receipts",
        "patient_revisions",
        "scheduling_changes",
        "scheduling_command_receipts",
      ].includes(row.table_name)
    ) {
      assert(
        row.service_select &&
          row.service_insert &&
          !row.service_update &&
          !row.service_delete &&
          !row.service_truncate,
        `${row.table_name} must expose only append-only service access`,
      );
    } else if (row.table_name === "patient_request_links") {
      assert(
        row.service_select && row.service_insert && !row.service_update && row.service_delete,
        "Patient request links must be explicitly removed before a different patient can be chosen",
      );
    } else {
      assert(
        row.service_select && row.service_insert && row.service_update && row.service_delete,
        `The service_role lacks CRUD on ${row.table_name}`,
      );
    }
  }

  const appointmentConstraints = await read("appointmentConstraints");
  for (const [name, owner, start, end] of [
    ["appointments_provider_no_overlap", "provider_id", "reserved_from", "reserved_until"],
    ["appointments_patient_no_overlap", "patient_id", "starts_at", "ends_at"],
  ]) {
    const constraint = appointmentConstraints.find((row) => row.conname === name);
    assert(
      constraint?.contype === "x" &&
        constraint.definition.includes(`${owner} WITH =`) &&
        constraint.definition.includes(`tstzrange(${start}, ${end}, '[)'::text) WITH &&`) &&
        constraint.definition.includes("status <> 'cancelled'::text"),
      `${name} must reject overlaps in every non-cancelled appointment`,
    );
  }
  assert(
    appointmentConstraints.some(
      (row) =>
        row.contype === "f" &&
        row.definition.includes("FOREIGN KEY (source_request_id, patient_id)") &&
        referencesTable(row.definition, "patient_request_links(request_id, patient_id)") &&
        row.definition.includes("ON DELETE SET NULL (source_request_id)"),
    ),
    "Intake cleanup must remove only the source link, preserving the appointment and patient",
  );
  const ownershipTriggers = await read("ownershipTriggers");
  assert(
    ownershipTriggers.length === 1 &&
      ownershipTriggers[0].definition.includes("BEFORE UPDATE OF patient_id") &&
      ownershipTriggers[0].definition.includes("request_workflow_managed") &&
      ownershipTriggers[0].definition.includes("portal_preserve_appointment_patient()"),
    "Appointment patient ownership must remain immutable",
  );
  const coordinationTriggers = await read("coordinationTriggers");
  assert(
    coordinationTriggers.length === 2 &&
      coordinationTriggers.every(
        (row) =>
          row.tgdeferrable &&
          row.tginitdeferred &&
          row.definition.includes("portal_check_request_appointment()"),
      ),
    "Request and appointment consistency must be checked at transaction end on both tables",
  );

  const billingConstraints = await read("billingConstraints");
  for (const [column, target] of [
    ["appointment_id", "appointments(id, patient_id)"],
    ["source_entry_id", "patient_billing_entries(id, patient_id)"],
  ]) {
    assert(
      billingConstraints.some(
        (row) =>
          row.contype === "f" &&
          row.definition.includes(`FOREIGN KEY (${column}, patient_id)`) &&
          referencesTable(row.definition, target),
      ),
      `Billing ${column} must belong to the ledger patient`,
    );
  }
  assert(
    billingConstraints.some(
      (row) => row.contype === "u" && row.definition.includes("UNIQUE (patient_id, version)"),
    ),
    "Billing entries must have one permanent entry per patient account version",
  );

  const clinicalConstraints = await read("clinicalConstraints");
  for (const [column, target] of [
    ["appointment_id", "appointments(id, patient_id)"],
    ["amends_id", "patient_clinical_records(id, patient_id)"],
  ]) {
    assert(
      clinicalConstraints.some(
        (row) =>
          row.contype === "f" &&
          row.definition.includes(`FOREIGN KEY (${column}, patient_id)`) &&
          referencesTable(row.definition, target) &&
          row.definition.includes("ON DELETE RESTRICT"),
      ),
      `Clinical ${column} must preserve its patient relationship`,
    );
  }
  const clinicalTriggers = await read("clinicalTriggers");
  assert(
    clinicalTriggers.length === 1 &&
      clinicalTriggers[0].definition.includes("BEFORE UPDATE") &&
      clinicalTriggers[0].definition.includes("portal_preserve_clinical_record()"),
    "Clinical ownership and signed content must remain protected",
  );

  const rpcRows = await read("rpc");
  const actualRpcs = rpcRows.map((row) => row.proname);
  assert(
    sameValues(actualRpcs, RPCS),
    `Portal RPC mismatch: expected ${RPCS.join(", ")}, received ${actualRpcs.join(", ")}`,
  );
  for (const rpc of rpcRows) {
    assert(
      rpc.identity_arguments === RPC_SIGNATURES[rpc.proname],
      `${rpc.proname} signature mismatch: ${rpc.identity_arguments}`,
    );
    assert(
      rpc.result_type === RPC_RESULTS[rpc.proname],
      `${rpc.proname} result mismatch: ${rpc.result_type}`,
    );
    assert(!rpc.prosecdef, `${rpc.proname} must use SECURITY INVOKER`);
    assert(
      rpc.config.split(",").includes('search_path=""'),
      `${rpc.proname} does not pin an empty search_path`,
    );
    assert(!rpc.anon_execute, `${rpc.proname} is executable by anon`);
    assert(!rpc.authenticated_execute, `${rpc.proname} is executable by authenticated`);
    assert(rpc.service_execute, `${rpc.proname} is not executable by service_role`);
    const definition = rpc.definition.toLowerCase();
    const auditSource = AUDIT_RPC_SOURCES[rpc.proname];
    if (auditSource) {
      const auditWrites = definition.match(/insert into public\.audit_log/g)?.length ?? 0;
      const sourceColumns = definition.match(/\bsource\s*,/g)?.length ?? 0;
      const correlationColumns = definition.match(/\bcorrelation_id\s*,/g)?.length ?? 0;
      const sourceValues = definition.match(new RegExp(`'${auditSource}'`, "g"))?.length ?? 0;
      assert(
        auditWrites > 0 &&
          sourceColumns === auditWrites &&
          correlationColumns === auditWrites &&
          sourceValues >= auditWrites,
        `${rpc.proname} must classify every audit as ${auditSource} with one operation correlation id`,
      );
    }
    for (const { has, lacks = [], failure } of FUNCTION_BODY_RULES.filter(
      (rule) => rule.rpc === rpc.proname,
    )) {
      assert(
        has.every((pattern) => appearsIn(definition, pattern)) &&
          !lacks.some((pattern) => appearsIn(definition, pattern)),
        failure,
      );
    }
  }

  await verifyAuditExpiry(read);

  const retiredRpcRows = await read("retiredRpc");
  const retiredIdentities = retiredRpcRows.filter((row) =>
    RETIRED_RPC_SIGNATURES.some(
      (rpc) => rpc.name === row.proname && rpc.signature === row.identity_arguments,
    ),
  );
  assert(
    retiredIdentities.length === 0,
    `Retired portal RPCs still exist: ${retiredIdentities.map((row) => row.proname).join(", ")}`,
  );

  console.log(`Verified ${target} tables (${actualTables.length}): ${actualTables.join(", ")}`);
  console.log(`Verified ${target} RLS: 0 public tables without row security`);
  for (const migration of Object.keys(REQUIRED_MIGRATIONS)) {
    console.log(`Verified ${target} migration: ${migration}`);
  }
  console.log(
    `Verified ${target} appointment-request workflow: versioned state shape, legacy-review safety, immutable command evidence, outbox, and hold-aware deletion`,
  );
  console.log(`Verified ${target} intake limiter: persistent private table, RLS, service-only ACL`);
  console.log(
    `Verified ${target} analytics_daily: persistent private table, RLS, service-only ACL, event vocabulary`,
  );
  console.log(
    `Verified ${target} portal_release_states: per-staff key, bounded release id and engagement counters, RLS, service-only ACL`,
  );
  console.log(`Verified ${target} staff_profiles.onboarded_at: nullable timestamptz, no default`);
  console.log(
    `Verified ${target} staff_tours: per-account tour key, tour and status vocabulary, RLS, service-only ACL; portal_tour_dismissed_at retired`,
  );
  console.log(
    `Verified ${target} audit provenance: nullable historical columns, constrained source vocabulary, correlated classified writes`,
  );
  console.log(
    `Verified ${target} policies=${actualPolicies.length}, least-privilege table ACLs=${privilegeRows.length}`,
  );
  console.log(`Verified ${target} service-only SECURITY INVOKER RPCs=${actualRpcs.length}`);
  console.log(
    `Verified ${target} retired portal objects absent: tables=${RETIRED_TABLES.length}, RPCs=${RETIRED_RPC_SIGNATURES.length}`,
  );
}

/** Signs in and writes fictional rows, then removes them. Preview Branches only. */
async function verifyPreviewBehavior(config) {
  const { email } = config;
  const session = await signIn(config);
  const { user } = session;
  assert(user.email?.trim().toLowerCase() === email, "Seed admin sign-in returned the wrong user");
  console.log(`Verified branch ${PREVIEW_ONLY_CHECKS.signIn}`);

  await Promise.all(
    TABLES.map((table) =>
      assertSelectDeniedAsUser({
        url: config.url,
        anonKey: config.anonKey,
        accessToken: session.accessToken,
        table,
        query: "select=*&limit=1",
      }),
    ),
  );
  console.log(`Verified branch ${PREVIEW_ONLY_CHECKS.dataApiDenial}`);

  await assertAtomicAuditRollback(config);
  console.log(`Verified branch ${PREVIEW_ONLY_CHECKS.auditRollback}`);
  await assertStaffRequestCreation(config);
  console.log(`Verified branch ${PREVIEW_ONLY_CHECKS.staffRequest}`);

  const encodedEmail = encodeURIComponent(email);
  const [staffRows, recipientRows] = await Promise.all([
    selectRows({
      url: config.url,
      serviceKey: config.serviceKey,
      table: "staff_profiles",
      query: `select=id,user_id,email,role,active,onboarded_at,staff_tours(tour,status)&email=eq.${encodedEmail}`,
    }),
    selectRows({
      url: config.url,
      serviceKey: config.serviceKey,
      table: "notification_recipients",
      query: `select=id,email,active&email=eq.${encodedEmail}`,
    }),
  ]);

  const staffRow = staffProfileRowSchema.safeParse(staffRows[0]);
  assert(
    staffRows.length === 1 &&
      staffRow.success &&
      staffRow.data.user_id === user.id &&
      staffRow.data.role === "admin" &&
      staffRow.data.active === true,
    "Seed admin staff profile is missing or incorrect",
  );
  const seedTours = z.array(staffTourRowSchema).safeParse(staffRows[0]?.staff_tours);
  assert(
    seedTours.success &&
      seedTours.data.some((row) => row.tour === "admin" && row.status === "finished"),
    "Seed admin must have finished the admin tour so the suite's pages open without a tip",
  );
  assert(
    recipientRows.length === 1 && recipientRows[0].active === true,
    "Seed notification recipient is missing or inactive",
  );
  console.log(
    `Verified branch seed rows: staff_profiles=${staffRows.length}, notification_recipients=${recipientRows.length}`,
  );
}

/** Reads the admin account the Preview run proves by signing in. No identity data comes back. */
async function verifyProductionAdmin({ accessToken, ref, email }) {
  const rows = await queryProductionReadOnly({
    accessToken,
    ref,
    query: `
      select
        s.role,
        s.active,
        s.onboarded_at is not null as onboarded,
        exists (
          select 1 from auth.users as u
          where u.id = s.user_id
            and pg_catalog.lower(u.email) = '${email}'
            and u.email_confirmed_at is not null
            and u.deleted_at is null
            and (u.banned_until is null or u.banned_until <= pg_catalog.now())
        ) as auth_account_usable,
        exists (
          select 1 from public.staff_tours as t
          where t.staff_user_id = s.user_id and t.tour = 'admin' and t.status = 'finished'
        ) as admin_tour_finished,
        (
          select pg_catalog.count(*)::int from public.notification_recipients as r
          where r.email = '${email}' and r.active
        ) as active_recipients
      from public.staff_profiles as s
      where s.email = '${email}';
    `,
  });
  const [admin] = rows;
  assert(
    rows.length === 1 &&
      admin.role === "admin" &&
      admin.active === true &&
      admin.onboarded === true,
    "Production admin staff profile is missing or incorrect",
  );
  assert(
    admin.auth_account_usable === true,
    "Production admin has no confirmed, active Auth account under the same address",
  );
  assert(admin.admin_tour_finished === true, "Production admin has not finished the admin tour");
  assert(
    admin.active_recipients === 1,
    "Production admin notification recipient is missing or inactive",
  );
  console.log(
    "Verified prod admin rows: active onboarded admin profile, confirmed Auth account, finished tour, active recipient",
  );
}

async function verifyPreview() {
  const config = previewConfig();
  await withBranchDatabase(config.ref, async (queryDatabase) => {
    await verifyCatalog("branch", readAhead(queryDatabase));
    await verifyPreviewBehavior({ ...config, queryDatabase });
  });
}

async function verifyProduction() {
  const config = productionConfig();
  await assertReadOnlySession(config);
  console.log("Verified prod session: supabase_read_only_user in a read-only transaction");
  await verifyCatalog("prod", (name) =>
    queryProductionReadOnly({
      accessToken: config.accessToken,
      ref: config.ref,
      query: CATALOG_QUERIES[name],
    }),
  );
  await verifyProductionAdmin(config);
  for (const check of Object.values(PREVIEW_ONLY_CHECKS)) {
    console.log(`Not run on prod, Preview only: ${check}`);
  }
}

async function main() {
  const target = parseTarget(process.argv.slice(2));
  try {
    process.loadEnvFile(".env.local");
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
  await (target === "prod" ? verifyProduction() : verifyPreview());
}

/* Resolved first: through a symlinked path the comparison would fail and skip every check. */
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Schema verification failed");
    process.exitCode = 1;
  });
}
