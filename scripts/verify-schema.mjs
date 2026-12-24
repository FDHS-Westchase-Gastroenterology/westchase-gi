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

import { asJsonObject, asJsonString, jsonSchema } from "../src/lib/json.ts";
import { queryBranchDatabase } from "./branch-database.mjs";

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
const PHASE_C_MIGRATION = {
  version: "20260714224219",
  name: "close_portal_data_api_and_atomic_audits",
};
const ONBOARDING_MIGRATION = {
  version: "20260715023258",
  name: "complete_staff_onboarding",
};
const PASSWORD_RESET_LOCK_MIGRATION = {
  version: "20260715025435",
  name: "serialize_password_reset_deactivation",
};
const REVIEW_QR_RETIREMENT_MIGRATION = {
  version: "20260716132839",
  name: "retire_review_qr_registry_asset",
};
const SOFTWARE_REGISTRY_RETIREMENT_MIGRATION = {
  version: "20260716151327",
  name: "retire_software_registry",
};
const PORTAL_TOUR_MIGRATION = {
  version: "20260720102654",
  name: "add_portal_staff_tour",
};
const INTAKE_RATE_LIMIT_MIGRATION = {
  version: "20260725133049",
  name: "harden_intake_rate_limits",
};
const DATA_LIFECYCLE_MIGRATION = {
  version: "20260725170000",
  name: "add_request_data_lifecycle",
};
const CALL_OUTCOME_MIGRATION = {
  version: "20260727013641",
  name: "add_atomic_call_outcome",
};
const AUDIT_PROVENANCE_MIGRATION = {
  version: "20260727070521",
  name: "add_audit_provenance_and_recipient_label_update",
};
const ANALYTICS_MIGRATION = {
  version: "20260728223000",
  name: "add_patient_analytics_daily",
};
const PORTAL_RELEASE_STATE_MIGRATION = {
  version: "20260729095026",
  name: "add_portal_release_briefing_state",
};
const PORTAL_RELEASE_ENGAGEMENT_MIGRATION = {
  version: "20260729105056",
  name: "add_portal_release_engagement_telemetry",
};
const PORTAL_RELEASE_GUIDE_FIX_MIGRATION = {
  version: "20260729105736",
  name: "fix_portal_release_guide_timestamp",
};
const CALL_OUTCOME_UNDO_MIGRATION = {
  version: "20260729172311",
  name: "add_atomic_call_outcome_undo",
};
const RECIPIENT_MUTATIONS_MIGRATION = {
  version: "20260802005123",
  name: "atomic_notification_recipient_mutations",
};
const APPOINTMENT_WORKFLOW_AUTHORITY_MIGRATION = {
  version: "20260806120000",
  name: "appointment_workflow_authority",
};
const NEW_REQUEST_PRINT_PACKET_MIGRATION = {
  version: "20260809214522",
  name: "prepare_new_request_print_packet",
};
const PRINT_PACKET_COALESCE_REPAIR_MIGRATION = {
  version: "20260809221925",
  name: "repair_print_packet_coalesce",
};
const PRINT_PACKET_RETURN_STATEMENT_FIX_MIGRATION = {
  version: "20260809222335",
  name: "fix_print_packet_return_statement",
};
const STAFF_REQUEST_CREATION_MIGRATION = {
  version: "20260817153511",
  name: "create_staff_authored_requests",
};
const RECEIPT_SERVICE_GRANT_MIGRATION = {
  version: "20260817164844",
  name: "restrict_receipt_service_grant",
};
const QUEUE_INTEGRITY_CALL_AGAIN_MIGRATION = {
  version: "20260822201152",
  name: "queue_integrity_call_again_authority",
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

async function assertStaffRequestCreation({ url, serviceKey, ref }) {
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
  let requestId = null;

  try {
    const first = await callServiceRpc({
      url,
      serviceKey,
      name: "portal_create_staff_request",
      body: {
        p_actor_email: actorEmail,
        p_idempotency_key: idempotencyKey,
        p_request: payload,
      },
    });
    const createdRequestId = uuidSchema.safeParse(first.payload);
    assert(first.response.ok && createdRequestId.success, "Staff request creation failed");
    requestId = createdRequestId.data;

    async function readEffects() {
      const encodedId = encodeURIComponent(requestId);
      const [requests, events, audits, outbox] = await Promise.all([
        selectRows({
          url,
          serviceKey,
          table: "requests",
          query: `select=id,status,locale,source_path&id=eq.${encodedId}`,
        }),
        selectRows({
          url,
          serviceKey,
          table: "request_events",
          query: `select=id,type,status,meta&request_id=eq.${encodedId}`,
        }),
        selectRows({
          url,
          serviceKey,
          table: "audit_log",
          query: `select=id,actor_email,action,entity,entity_id,source,detail&entity_id=eq.${encodedId}`,
        }),
        selectRows({
          url,
          serviceKey,
          table: "notification_outbox",
          query: `select=id&request_id=eq.${encodedId}`,
        }),
      ]);
      return { requests, events, audits, outbox };
    }

    function assertEffects(effects) {
      assert(
        effects.requests.length === 1 &&
          effects.requests[0].status === "new" &&
          effects.requests[0].locale === "en" &&
          effects.requests[0].source_path === "/admin/requests/new",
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

    const replay = await callServiceRpc({
      url,
      serviceKey,
      name: "portal_create_staff_request",
      body: {
        p_actor_email: actorEmail,
        p_idempotency_key: idempotencyKey,
        p_request: payload,
      },
    });
    assert(
      replay.response.ok && replay.payload === requestId,
      "Exact staff request replay did not return the original request",
    );
    assertEffects(await readEffects());

    const conflict = await callServiceRpc({
      url,
      serviceKey,
      name: "portal_create_staff_request",
      body: {
        p_actor_email: actorEmail,
        p_idempotency_key: idempotencyKey,
        p_request: { ...payload, location: "lutz" },
      },
    });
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
        queryBranchDatabase({
          ref,
          query: `
            delete from public.audit_log
            where entity_id = '${requestId}' and action = 'request.create'
            returning id;
          `,
        }),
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
    const response = await fetch(`${url}/rest/v1/rpc/portal_log_call_outcome`, {
      method: "POST",
      headers: {
        ...serviceHeaders(serviceKey),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_actor_email: "",
        p_request_id: requestId,
        p_outcome: "voicemail",
        p_note: "TEST forced audit rollback",
        p_follow_up_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    });
    const payload = await parseResponse(response);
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
async function verifyAuditExpiry({ queryDatabase, accessToken, ref }) {
  const roleRows = await queryDatabase({
    accessToken,
    ref,
    query: `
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
  });
  assert(roleRows.length === 1, "The audit_retention role is missing");
  const [role] = roleRows;
  assert(
    role.rolcanlogin === false &&
      role.rolsuper === false &&
      role.rolbypassrls === true &&
      role.rolcreaterole === false &&
      role.rolcreatedb === false &&
      role.rolreplication === false &&
      role.member_of === 0 &&
      role.app_member === false &&
      role.relations_owned === 0,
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

  const functionRows = await queryDatabase({
    accessToken,
    ref,
    query: `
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
  });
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

/** The checks both targets run. They only read, through the `queryDatabase` the target supplies. */
async function verifyCatalog({ target, queryDatabase, accessToken, config }) {
  const tableList = TABLES.map((name) => `'${name}'`).join(", ");
  const retiredTableList = RETIRED_TABLES.map((name) => `'${name}'`).join(", ");
  const rpcList = RPCS.map((name) => `'${name}'`).join(", ");
  const retiredRpcList = RETIRED_RPC_SIGNATURES.map(({ name }) => `'${name}'`).join(", ");

  const migrationRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select version, name
      from supabase_migrations.schema_migrations
      order by version;
    `,
  });
  assert(
    migrationRows.some(
      (row) =>
        row.version === "20260906214913" && row.name === "patient_registry_and_request_links",
    ),
    "Patient registry and request-link migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === "20260906222923" && row.name === "scheduling_providers_and_appointments",
    ),
    "Provider availability and appointment migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) => row.version === "20260906231144" && row.name === "patient_billing_ledger",
    ),
    "Patient billing ledger migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) => row.version === "20260907000133" && row.name === "complete_request_worklists",
    ),
    "Complete request worklist migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) => row.version === "20260907003004" && row.name === "optional_patient_clinical_records",
    ),
    "Optional patient clinical record migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === "20260907010143" && row.name === "coordinate_requests_and_appointments",
    ),
    "Coordinated request and appointment migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) => row.version === "20260930203000" && row.name === "schedule_month_summary",
    ),
    "Schedule month summary migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) => row.version === "20260930230000" && row.name === "card_booking_month_availability",
    ),
    "Card booking month availability migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) => row.version === PHASE_C_MIGRATION.version && row.name === PHASE_C_MIGRATION.name,
    ),
    `Phase C migration ${PHASE_C_MIGRATION.version}_${PHASE_C_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === ONBOARDING_MIGRATION.version && row.name === ONBOARDING_MIGRATION.name,
    ),
    `Onboarding migration ${ONBOARDING_MIGRATION.version}_${ONBOARDING_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PASSWORD_RESET_LOCK_MIGRATION.version &&
        row.name === PASSWORD_RESET_LOCK_MIGRATION.name,
    ),
    `Password-reset lock migration ${PASSWORD_RESET_LOCK_MIGRATION.version}_${PASSWORD_RESET_LOCK_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === REVIEW_QR_RETIREMENT_MIGRATION.version &&
        row.name === REVIEW_QR_RETIREMENT_MIGRATION.name,
    ),
    `Review-QR retirement migration ${REVIEW_QR_RETIREMENT_MIGRATION.version}_${REVIEW_QR_RETIREMENT_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === SOFTWARE_REGISTRY_RETIREMENT_MIGRATION.version &&
        row.name === SOFTWARE_REGISTRY_RETIREMENT_MIGRATION.name,
    ),
    `Software-registry retirement migration ${SOFTWARE_REGISTRY_RETIREMENT_MIGRATION.version}_${SOFTWARE_REGISTRY_RETIREMENT_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PORTAL_TOUR_MIGRATION.version && row.name === PORTAL_TOUR_MIGRATION.name,
    ),
    `Portal-tour migration ${PORTAL_TOUR_MIGRATION.version}_${PORTAL_TOUR_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === INTAKE_RATE_LIMIT_MIGRATION.version &&
        row.name === INTAKE_RATE_LIMIT_MIGRATION.name,
    ),
    `Intake rate-limit migration ${INTAKE_RATE_LIMIT_MIGRATION.version}_${INTAKE_RATE_LIMIT_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === DATA_LIFECYCLE_MIGRATION.version &&
        row.name === DATA_LIFECYCLE_MIGRATION.name,
    ),
    `Data-lifecycle migration ${DATA_LIFECYCLE_MIGRATION.version}_${DATA_LIFECYCLE_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === CALL_OUTCOME_MIGRATION.version && row.name === CALL_OUTCOME_MIGRATION.name,
    ),
    `Call-outcome migration ${CALL_OUTCOME_MIGRATION.version}_${CALL_OUTCOME_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === AUDIT_PROVENANCE_MIGRATION.version &&
        row.name === AUDIT_PROVENANCE_MIGRATION.name,
    ),
    `Audit-provenance migration ${AUDIT_PROVENANCE_MIGRATION.version}_${AUDIT_PROVENANCE_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) => row.version === ANALYTICS_MIGRATION.version && row.name === ANALYTICS_MIGRATION.name,
    ),
    `Analytics migration ${ANALYTICS_MIGRATION.version}_${ANALYTICS_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PORTAL_RELEASE_STATE_MIGRATION.version &&
        row.name === PORTAL_RELEASE_STATE_MIGRATION.name,
    ),
    `Portal release-state migration ${PORTAL_RELEASE_STATE_MIGRATION.version}_${PORTAL_RELEASE_STATE_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PORTAL_RELEASE_ENGAGEMENT_MIGRATION.version &&
        row.name === PORTAL_RELEASE_ENGAGEMENT_MIGRATION.name,
    ),
    `Portal release-engagement migration ${PORTAL_RELEASE_ENGAGEMENT_MIGRATION.version}_${PORTAL_RELEASE_ENGAGEMENT_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PORTAL_RELEASE_GUIDE_FIX_MIGRATION.version &&
        row.name === PORTAL_RELEASE_GUIDE_FIX_MIGRATION.name,
    ),
    `Portal release guide fix migration ${PORTAL_RELEASE_GUIDE_FIX_MIGRATION.version}_${PORTAL_RELEASE_GUIDE_FIX_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === CALL_OUTCOME_UNDO_MIGRATION.version &&
        row.name === CALL_OUTCOME_UNDO_MIGRATION.name,
    ),
    `Call-outcome undo migration ${CALL_OUTCOME_UNDO_MIGRATION.version}_${CALL_OUTCOME_UNDO_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === RECIPIENT_MUTATIONS_MIGRATION.version &&
        row.name === RECIPIENT_MUTATIONS_MIGRATION.name,
    ),
    `Recipient-mutations migration ${RECIPIENT_MUTATIONS_MIGRATION.version}_${RECIPIENT_MUTATIONS_MIGRATION.name} is not applied`,
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === APPOINTMENT_WORKFLOW_AUTHORITY_MIGRATION.version &&
        row.name === APPOINTMENT_WORKFLOW_AUTHORITY_MIGRATION.name,
    ),
    "Appointment-workflow authority migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === NEW_REQUEST_PRINT_PACKET_MIGRATION.version &&
        row.name === NEW_REQUEST_PRINT_PACKET_MIGRATION.name,
    ),
    "New-request print-packet migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PRINT_PACKET_COALESCE_REPAIR_MIGRATION.version &&
        row.name === PRINT_PACKET_COALESCE_REPAIR_MIGRATION.name,
    ),
    "Print-packet coalesce repair migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === PRINT_PACKET_RETURN_STATEMENT_FIX_MIGRATION.version &&
        row.name === PRINT_PACKET_RETURN_STATEMENT_FIX_MIGRATION.name,
    ),
    "Print-packet return-statement fix migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === STAFF_REQUEST_CREATION_MIGRATION.version &&
        row.name === STAFF_REQUEST_CREATION_MIGRATION.name,
    ),
    "Staff-request creation migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === RECEIPT_SERVICE_GRANT_MIGRATION.version &&
        row.name === RECEIPT_SERVICE_GRANT_MIGRATION.name,
    ),
    "Receipt service-grant restriction migration is not applied",
  );
  assert(
    migrationRows.some(
      (row) =>
        row.version === QUEUE_INTEGRITY_CALL_AGAIN_MIGRATION.version &&
        row.name === QUEUE_INTEGRITY_CALL_AGAIN_MIGRATION.name,
    ),
    "Queue-integrity call-again migration is not applied",
  );

  const onboardingColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'staff_profiles'
        and column_name = 'onboarded_at';
    `,
  });
  assert(
    onboardingColumnRows.length === 1 &&
      onboardingColumnRows[0].data_type === "timestamp with time zone" &&
      onboardingColumnRows[0].is_nullable === "YES" &&
      onboardingColumnRows[0].column_default === null,
    "staff_profiles.onboarded_at must be nullable timestamptz with no default",
  );

  const retiredTourColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select column_name
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'staff_profiles'
        and column_name = 'portal_tour_dismissed_at';
    `,
  });
  assert(
    retiredTourColumnRows.length === 0,
    "staff_profiles.portal_tour_dismissed_at is retired; staff_tours holds tour state",
  );

  const staffTourColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select column_name, data_type, is_nullable
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'staff_tours'
      order by ordinal_position;
    `,
  });
  const staffTourConstraintRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select conname, pg_catalog.pg_get_constraintdef(oid) as definition
      from pg_catalog.pg_constraint
      where conrelid = 'public.staff_tours'::pg_catalog.regclass
      order by conname;
    `,
  });
  const staffTourAclRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select
        c.relrowsecurity,
        pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT') as authenticated_insert,
        pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') as service_insert
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'staff_tours' and c.relkind = 'r';
    `,
  });
  const staffTourConstraint = (name) =>
    staffTourConstraintRows.find((row) => row.conname === name)?.definition?.toLowerCase() ?? "";
  assert(
    sameValues(
      staffTourColumnRows.map((row) => row.column_name),
      ["staff_user_id", "tour", "status", "recorded_at"],
    ) &&
      staffTourColumnRows.every((row) => row.is_nullable === "NO") &&
      staffTourConstraint("staff_tours_pkey").includes("staff_user_id, tour") &&
      staffTourConstraint("staff_tours_staff_user_id_fkey").includes("on delete cascade") &&
      staffTourConstraint("staff_tours_tour_valid").includes("'front_desk'") &&
      staffTourConstraint("staff_tours_tour_valid").includes("'admin'") &&
      staffTourConstraint("staff_tours_status_valid").includes("'pending'") &&
      staffTourConstraint("staff_tours_status_valid").includes("'finished'") &&
      staffTourConstraint("staff_tours_status_valid").includes("'skipped'") &&
      staffTourAclRows.length === 1 &&
      staffTourAclRows[0].relrowsecurity === true &&
      staffTourAclRows[0].anon_select === false &&
      staffTourAclRows[0].authenticated_select === false &&
      staffTourAclRows[0].authenticated_insert === false &&
      staffTourAclRows[0].service_select === true &&
      staffTourAclRows[0].service_insert === true,
    "staff_tours must key one front desk or admin tour record per staff account, cascade with the profile, and stay service-role-only",
  );

  const requestLocationColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'scheduling_locations'
        and column_name = 'request_location';
    `,
  });
  assert(
    requestLocationColumnRows.length === 1 &&
      requestLocationColumnRows[0].data_type === "text" &&
      requestLocationColumnRows[0].is_nullable === "YES" &&
      requestLocationColumnRows[0].column_default === null,
    "scheduling_locations.request_location must be nullable text with no default",
  );

  const portalReleaseColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select column_name, data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'portal_release_states'
      order by ordinal_position;
    `,
  });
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
      portalReleaseColumnRows.find((row) => row.column_name === "staff_user_id")?.data_type ===
        "uuid" &&
      portalReleaseColumnRows.find((row) => row.column_name === "release_id")?.data_type ===
        "text" &&
      portalReleaseColumnRows
        .filter((row) => row.column_name.endsWith("_at"))
        .every((row) => row.data_type === "timestamp with time zone") &&
      portalReleaseColumnRows.find((row) => row.column_name === "first_opened_at")?.is_nullable ===
        "NO" &&
      portalReleaseColumnRows.find((row) => row.column_name === "acknowledged_at")?.is_nullable ===
        "YES" &&
      portalReleaseColumnRows.find((row) => row.column_name === "hidden_at")?.is_nullable ===
        "YES" &&
      portalReleaseColumnRows.find((row) => row.column_name === "last_viewed_at")?.is_nullable ===
        "NO" &&
      portalReleaseColumnRows
        .filter((row) => row.column_name.endsWith("_count"))
        .every(
          (row) =>
            row.data_type === "integer" && row.is_nullable === "NO" && row.column_default !== null,
        ),
    "portal_release_states must contain the per-staff release state and bounded engagement telemetry",
  );

  const portalReleaseConstraintRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select conname, contype, pg_catalog.pg_get_constraintdef(oid) as definition
      from pg_catalog.pg_constraint
      where conrelid = 'public.portal_release_states'::pg_catalog.regclass
      order by conname;
    `,
  });
  const portalReleasePrimaryKey = portalReleaseConstraintRows.find(
    (row) => row.conname === "portal_release_states_pkey",
  );
  const portalReleaseIdCheck = portalReleaseConstraintRows.find(
    (row) => row.conname === "portal_release_states_release_id_valid",
  );
  const portalReleaseViewCountCheck = portalReleaseConstraintRows.find(
    (row) => row.conname === "portal_release_states_view_count_valid",
  );
  const portalReleaseViewTimestampCheck = portalReleaseConstraintRows.find(
    (row) => row.conname === "portal_release_states_view_timestamps_valid",
  );
  const portalReleaseGuideCheck = portalReleaseConstraintRows.find(
    (row) => row.conname === "portal_release_states_guide_engagement_valid",
  );
  const portalReleaseDismissCheck = portalReleaseConstraintRows.find(
    (row) => row.conname === "portal_release_states_dismiss_engagement_valid",
  );
  assert(
    ["p", 112].includes(portalReleasePrimaryKey?.contype) &&
      portalReleasePrimaryKey.definition.toLowerCase().includes("staff_user_id, release_id") &&
      ["c", 99].includes(portalReleaseIdCheck?.contype) &&
      portalReleaseIdCheck.definition.toLowerCase().includes("btrim") &&
      portalReleaseIdCheck.definition.toLowerCase().includes("80") &&
      ["c", 99].includes(portalReleaseViewCountCheck?.contype) &&
      portalReleaseViewCountCheck.definition.includes("2147483647") &&
      ["c", 99].includes(portalReleaseViewTimestampCheck?.contype) &&
      portalReleaseViewTimestampCheck.definition.includes("last_viewed_at") &&
      ["c", 99].includes(portalReleaseGuideCheck?.contype) &&
      portalReleaseGuideCheck.definition.includes("guide_open_count") &&
      ["c", 99].includes(portalReleaseDismissCheck?.contype) &&
      portalReleaseDismissCheck.definition.includes("dismiss_count"),
    "portal_release_states must use the staff/release key and enforce bounded, timestamp-consistent engagement telemetry",
  );

  const tableRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select table_name
      from information_schema.tables
      where table_schema = 'public'
        and table_name in (${tableList})
      order by table_name;
    `,
  });
  const actualTables = tableRows.map((row) => row.table_name).sort();
  assert(
    sameValues(actualTables, TABLES),
    `Schema table mismatch: expected ${TABLES.join(", ")}, received ${actualTables.join(", ")}`,
  );

  const retiredTableRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select table_name
      from information_schema.tables
      where table_schema = 'public'
        and table_name in (${retiredTableList});
    `,
  });
  assert(
    retiredTableRows.length === 0,
    `Retired portal tables still exist: ${retiredTableRows.map((row) => row.table_name).join(", ")}`,
  );

  const requestLifecycleColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select column_name, data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'requests'
        and column_name in (
          'closure_disposition',
          'closure_provenance',
          'closure_reason',
          'closed_at',
          'follow_up_at',
          'legacy_review_required',
          'record_handoff_at',
          'retention_hold_at',
          'retention_hold_by',
          'retention_hold_reason',
          'version'
        )
      order by column_name;
    `,
  });
  const expectedLifecycleColumns = [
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
  const nullableLifecycleColumns = new Set([
    "closed_at",
    "closure_disposition",
    "closure_provenance",
    "closure_reason",
    "follow_up_at",
    "record_handoff_at",
    "retention_hold_at",
    "retention_hold_by",
    "retention_hold_reason",
  ]);
  assert(
    sameValues(
      requestLifecycleColumnRows.map((row) => row.column_name),
      expectedLifecycleColumns,
    ) &&
      requestLifecycleColumnRows.every(
        (row) =>
          !nullableLifecycleColumns.has(row.column_name) ||
          (row.is_nullable === "YES" && row.column_default === null),
      ) &&
      requestLifecycleColumnRows.find((row) => row.column_name === "version")?.data_type ===
        "bigint" &&
      requestLifecycleColumnRows.find((row) => row.column_name === "version")?.is_nullable ===
        "NO" &&
      requestLifecycleColumnRows.find((row) => row.column_name === "version")?.column_default !==
        null &&
      requestLifecycleColumnRows.find((row) => row.column_name === "legacy_review_required")
        ?.data_type === "boolean" &&
      requestLifecycleColumnRows.find((row) => row.column_name === "legacy_review_required")
        ?.is_nullable === "NO" &&
      requestLifecycleColumnRows.find((row) => row.column_name === "legacy_review_required")
        ?.column_default !== null,
    "Appointment-workflow columns are missing or do not preserve the required nullable/default contract",
  );

  const auditProvenanceColumnRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select column_name, data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'audit_log'
        and column_name in ('source', 'correlation_id')
      order by column_name;
    `,
  });
  assert(
    sameValues(
      auditProvenanceColumnRows.map((row) => row.column_name),
      ["correlation_id", "source"],
    ) &&
      auditProvenanceColumnRows.every(
        (row) => row.is_nullable === "YES" && row.column_default === null,
      ) &&
      auditProvenanceColumnRows.find((row) => row.column_name === "correlation_id")?.data_type ===
        "uuid" &&
      auditProvenanceColumnRows.find((row) => row.column_name === "source")?.data_type === "text",
    "Audit provenance columns must be nullable uuid/text with no defaults",
  );

  const auditSourceConstraintRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select pg_catalog.pg_get_constraintdef(oid) as definition
      from pg_catalog.pg_constraint
      where conrelid = 'public.audit_log'::pg_catalog.regclass
        and conname = 'audit_log_source_valid';
    `,
  });
  const auditSourceConstraint = auditSourceConstraintRows[0]?.definition?.toLowerCase() ?? "";
  assert(
    auditSourceConstraintRows.length === 1 &&
      auditSourceConstraint.includes("'staff'") &&
      auditSourceConstraint.includes("'system'") &&
      auditSourceConstraint.includes("'acceptance'"),
    "audit_log.source must allow only staff, system, acceptance, or null",
  );

  const requestConstraintRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select conname, pg_catalog.pg_get_constraintdef(oid) as definition
      from pg_catalog.pg_constraint
      where conrelid = 'public.requests'::pg_catalog.regclass
        and conname in (
          'requests_name_length',
          'requests_phone_length',
          'requests_email_length',
          'requests_closure_disposition_valid',
          'requests_closure_reason_valid',
          'requests_retention_hold_state_valid',
          'requests_status_valid',
          'requests_workflow_shape_valid'
        )
      order by conname;
    `,
  });
  const expectedRequestConstraints = [
    "requests_closure_disposition_valid",
    "requests_closure_reason_valid",
    "requests_email_length",
    "requests_name_length",
    "requests_phone_length",
    "requests_retention_hold_state_valid",
    "requests_status_valid",
    "requests_workflow_shape_valid",
  ];
  const requestStatusConstraint =
    requestConstraintRows
      .find((row) => row.conname === "requests_status_valid")
      ?.definition?.toLowerCase() ?? "";
  const workflowConstraint =
    requestConstraintRows
      .find((row) => row.conname === "requests_workflow_shape_valid")
      ?.definition?.toLowerCase() ?? "";
  assert(
    sameValues(
      requestConstraintRows.map((row) => row.conname),
      expectedRequestConstraints,
    ) &&
      requestStatusConstraint.includes("'booked'") &&
      !requestStatusConstraint.includes("'scheduled'") &&
      workflowConstraint.includes("legacy_review_required") &&
      workflowConstraint.includes("closure_reason"),
    `Request constraints mismatch: ${requestConstraintRows.map((row) => row.conname).join(", ")}`,
  );

  const transitionEvidenceRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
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
  });
  const transitionEvidence = transitionEvidenceRows[0];
  const transitionEvidenceConstraint = transitionEvidence?.definition?.toLowerCase() ?? "";
  assert(
    transitionEvidenceRows.length === 1 &&
      transitionEvidence?.data_type === "timestamp with time zone" &&
      transitionEvidence?.is_nullable === "YES" &&
      transitionEvidence?.column_default === null &&
      transitionEvidence?.convalidated === false &&
      transitionEvidenceConstraint.includes("reopen_request") &&
      transitionEvidenceConstraint.includes("set_call_again") &&
      transitionEvidenceConstraint.includes("call_again_at is not null"),
    "request_transitions must enforce new call-again evidence without rewriting truthful legacy transitions",
  );

  const transitionCommandRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select pg_catalog.pg_get_constraintdef(oid) as definition
      from pg_catalog.pg_constraint
      where conrelid = 'public.request_transitions'::pg_catalog.regclass
        and conname = 'request_transitions_command_check';
    `,
  });
  assert(
    transitionCommandRows.length === 1 &&
      transitionCommandRows[0].definition.toLowerCase().includes("set_call_again") &&
      transitionCommandRows[0].definition.toLowerCase().includes("record_contact_and_close"),
    "request_transitions command vocabulary must include call-again repair and contact completion",
  );

  const intakeLimitRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select
        c.relpersistence,
        c.relrowsecurity,
        pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') as service_insert,
        pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') as service_update,
        pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') as service_delete
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'private'
        and c.relname = 'intake_rate_limits'
        and c.relkind = 'r';
    `,
  });
  assert(
    intakeLimitRows.length === 1 &&
      ["p", 112].includes(intakeLimitRows[0].relpersistence) &&
      intakeLimitRows[0].relrowsecurity === true &&
      intakeLimitRows[0].anon_select === false &&
      intakeLimitRows[0].authenticated_select === false &&
      intakeLimitRows[0].service_select === true &&
      intakeLimitRows[0].service_insert === true &&
      intakeLimitRows[0].service_update === true &&
      intakeLimitRows[0].service_delete === true,
    "private.intake_rate_limits must be persistent, RLS-enabled, and service-role-only",
  );

  const analyticsDailyRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select
        c.relpersistence,
        c.relrowsecurity,
        pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') as service_insert,
        pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') as service_update,
        pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') as service_delete
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'private'
        and c.relname = 'analytics_daily'
        and c.relkind = 'r';
    `,
  });
  assert(
    analyticsDailyRows.length === 1 &&
      ["p", 112].includes(analyticsDailyRows[0].relpersistence) &&
      analyticsDailyRows[0].relrowsecurity === true &&
      analyticsDailyRows[0].anon_select === false &&
      analyticsDailyRows[0].authenticated_select === false &&
      analyticsDailyRows[0].service_select === true &&
      analyticsDailyRows[0].service_insert === true &&
      analyticsDailyRows[0].service_update === true &&
      analyticsDailyRows[0].service_delete === true,
    "private.analytics_daily must be persistent, RLS-enabled, and service-role-only",
  );

  const analyticsEventConstraintRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select pg_catalog.pg_get_constraintdef(oid) as definition
      from pg_catalog.pg_constraint
      where conrelid = 'private.analytics_daily'::pg_catalog.regclass
        and conname = 'analytics_daily_event_valid';
    `,
  });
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

  const missingRlsRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select relname
      from pg_class as c
      join pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'r'
        and not c.relrowsecurity
      order by relname;
    `,
  });
  assert(
    missingRlsRows.length === 0,
    `Public tables without RLS: ${missingRlsRows.map((row) => row.relname).join(", ")}`,
  );

  const policyRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select policyname
      from pg_policies
      where schemaname = 'public'
        and tablename in (${tableList})
      order by policyname;
    `,
  });
  const actualPolicies = policyRows.map((row) => row.policyname).sort();
  assert(
    sameValues(actualPolicies, POLICIES),
    `RLS policy mismatch: expected ${POLICIES.join(", ")}, received ${actualPolicies.join(", ")}`,
  );

  const privilegeRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select
        c.relname as table_name,
        pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
        pg_catalog.has_table_privilege('anon', c.oid, 'INSERT') as anon_insert,
        pg_catalog.has_table_privilege('anon', c.oid, 'UPDATE') as anon_update,
        pg_catalog.has_table_privilege('anon', c.oid, 'DELETE') as anon_delete,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT') as authenticated_insert,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'UPDATE') as authenticated_update,
        pg_catalog.has_table_privilege('authenticated', c.oid, 'DELETE') as authenticated_delete,
        pg_catalog.has_any_column_privilege('anon', c.oid, 'SELECT') as anon_column_select,
        pg_catalog.has_any_column_privilege('authenticated', c.oid, 'SELECT')
          as authenticated_column_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
        pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') as service_insert,
        pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') as service_update,
        pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') as service_delete,
        pg_catalog.has_table_privilege('service_role', c.oid, 'TRUNCATE') as service_truncate
      from pg_catalog.pg_class as c
      join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname in (${tableList})
      order by c.relname;
    `,
  });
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

  const appointmentConstraints = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `select conname, contype, pg_get_constraintdef(oid) as definition
      from pg_constraint where conrelid = 'public.appointments'::regclass;`,
  });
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
  const ownershipTriggers = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `select pg_get_triggerdef(oid) as definition from pg_trigger
      where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_preserve_patient' and tgenabled <> 'D';`,
  });
  assert(
    ownershipTriggers.length === 1 &&
      ownershipTriggers[0].definition.includes("BEFORE UPDATE OF patient_id") &&
      ownershipTriggers[0].definition.includes("request_workflow_managed") &&
      ownershipTriggers[0].definition.includes("portal_preserve_appointment_patient()"),
    "Appointment patient ownership must remain immutable",
  );
  const coordinationTriggers = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `select tgname,tgdeferrable,tginitdeferred,pg_get_triggerdef(oid) as definition from pg_trigger
      where tgname in ('requests_appointment_consistent','appointments_request_consistent')
      and tgrelid in ('public.requests'::regclass,'public.appointments'::regclass) and tgenabled<>'D';`,
  });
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

  const billingConstraints = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `select contype, pg_get_constraintdef(oid) as definition
      from pg_constraint where conrelid = 'public.patient_billing_entries'::regclass;`,
  });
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

  const clinicalConstraints = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `select contype, pg_get_constraintdef(oid) as definition
      from pg_constraint where conrelid = 'public.patient_clinical_records'::regclass;`,
  });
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
  const clinicalTriggers = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `select pg_get_triggerdef(oid) as definition from pg_trigger
      where tgrelid = 'public.patient_clinical_records'::regclass
      and tgname = 'patient_clinical_records_preserve' and tgenabled <> 'D';`,
  });
  assert(
    clinicalTriggers.length === 1 &&
      clinicalTriggers[0].definition.includes("BEFORE UPDATE") &&
      clinicalTriggers[0].definition.includes("portal_preserve_clinical_record()"),
    "Clinical ownership and signed content must remain protected",
  );

  const rpcRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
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
        and p.proname in (${rpcList})
      order by p.proname;
    `,
  });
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
    const auditSource = AUDIT_RPC_SOURCES[rpc.proname];
    if (auditSource) {
      const definition = rpc.definition.toLowerCase();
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
    if (rpc.proname === "portal_record_staff_password_reset") {
      assert(
        rpc.definition.toLowerCase().includes("for update"),
        "portal_record_staff_password_reset must serialize against deactivation",
      );
    }
    if (rpc.proname === "portal_check_intake_rate_limit") {
      assert(
        rpc.definition.toLowerCase().includes("on conflict"),
        "portal_check_intake_rate_limit must claim buckets atomically",
      );
    }
    if (rpc.proname === "portal_record_analytics_event") {
      assert(
        rpc.definition.toLowerCase().includes("on conflict"),
        "portal_record_analytics_event must upsert rollups atomically",
      );
    }
    if (rpc.proname === "portal_prepare_new_request_print_packet") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("packet as materialized") &&
          definition.includes("snapshot as materialized") &&
          definition.includes("where request.status = 'new'") &&
          definition.includes("order by packet.created_at asc, packet.id asc") &&
          definition.includes("coalesce(") &&
          !definition.includes("pg_catalog.coalesce(") &&
          definition.includes("into v_packet") &&
          definition.includes("'row_count', snapshot.row_count") &&
          definition.includes("'status_filter', 'new'"),
        "portal_prepare_new_request_print_packet must materialize one ordered new set with built-in coalesce and a top-level statement for its result and audit count",
      );
    }
    if (rpc.proname === "portal_log_call_outcome") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("request.call_outcome") &&
          definition.includes("'booked'") &&
          definition.includes("'scheduled_transferred'") &&
          definition.includes("'reached_follow_up'") &&
          definition.includes("'voicemail'") &&
          definition.includes("'no_answer'") &&
          definition.includes("'wont_schedule'") &&
          definition.includes("'not_actionable'") &&
          definition.includes("'lifecycle'") &&
          definition.includes("'before'") &&
          definition.includes("'after'") &&
          definition.includes("'sequence'") &&
          definition.includes("a call-again time is required") &&
          definition.includes("p_follow_up_at is null"),
        "portal_log_call_outcome must lock the request, require dates for Contacted outcomes, audit once, preserve all seven outcomes, and snapshot lifecycle state",
      );
    }
    if (rpc.proname === "portal_apply_request_command") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("p_expected_version") &&
          definition.includes("idempotency_conflict") &&
          definition.includes("request_command_receipts") &&
          definition.includes("request_transitions") &&
          definition.includes("interval '15 minutes'") &&
          definition.includes("request.workflow_command") &&
          definition.includes("record_contact_attempt") &&
          definition.includes("record_contact_and_close") &&
          definition.includes("contact_completed") &&
          definition.includes("no_further_contact") &&
          definition.includes("reopen_request") &&
          definition.includes("set_call_again") &&
          definition.includes("next_call_again_at is null") &&
          definition.includes("v.follow_up_at is not null") &&
          definition.includes("t.prior_snapshot") &&
          definition.includes("migration_unconverted"),
        "portal_apply_request_command must serialize versions, require coherent call-again commands, restore stored snapshots, persist idempotency evidence, constrain undo, and audit each accepted workflow command",
      );
    }
    if (rpc.proname === "portal_execute_request_command") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("request_command_receipts") &&
          definition.includes("request_workflow_managed") &&
          definition.includes("request_transition_id=p_transition_id") &&
          definition.includes("portal_apply_request_command"),
        "The request command entry point must preserve replay and guard coordinated appointment changes",
      );
    }
    if (rpc.proname === "portal_create_request_with_outbox") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("insert into public.requests") &&
          definition.includes("insert into public.request_events") &&
          definition.includes("insert into public.notification_outbox") &&
          definition.includes("where active"),
        "portal_create_request_with_outbox must persist the request, creation evidence, and active-recipient outbox rows together",
      );
    }
    if (rpc.proname === "portal_create_staff_request") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("pg_advisory_xact_lock") &&
          definition.includes("staff_request_receipts") &&
          definition.includes("extensions.digest") &&
          definition.includes("insert into public.requests") &&
          definition.includes("insert into public.request_events") &&
          definition.includes("'request.create'") &&
          definition.includes('\'{"origin":"staff"}\'') &&
          !definition.includes("notification_outbox"),
        "portal_create_staff_request must serialize idempotency, atomically create staff provenance, and omit outbox work",
      );
    }
    if (rpc.proname === "portal_undo_call_outcome") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("'55000'") &&
          definition.includes("'call_outcome_undo'") &&
          definition.includes("'request.call_outcome_undo'") &&
          definition.includes("is distinct from") &&
          (definition.includes("set status='undone'") ||
            definition.includes("set status = 'undone'")) &&
          definition.includes("'restored_lifecycle'"),
        "portal_undo_call_outcome must lock, reject stale state, restore atomically, preserve history, and audit lifecycle-only metadata",
      );
    }
    if (rpc.proname === "portal_update_recipient_label") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("recipients.label_update") &&
          definition.includes("char_length") &&
          definition.includes("btrim"),
        "portal_update_recipient_label must lock, trim, cap, and audit the label change",
      );
    }
    if (rpc.proname === "portal_add_notification_recipient") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("insert into public.notification_recipients") &&
          definition.includes("recipients.add") &&
          definition.includes("lower") &&
          definition.includes("btrim") &&
          definition.includes("char_length"),
        "portal_add_notification_recipient must normalize, bound, insert, and audit the recipient",
      );
    }
    if (rpc.proname === "portal_toggle_notification_recipient") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("recipients.toggle") &&
          definition.includes("'from'") &&
          definition.includes("'to'"),
        "portal_toggle_notification_recipient must lock, update, and audit the active state",
      );
    }
    if (rpc.proname === "portal_remove_notification_recipient") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("for update") &&
          definition.includes("delete from public.notification_recipients") &&
          definition.includes("recipients.remove"),
        "portal_remove_notification_recipient must lock, delete, and audit the recipient",
      );
    }
    if (
      rpc.proname === "portal_open_staff_release" ||
      rpc.proname === "portal_acknowledge_staff_release" ||
      rpc.proname === "portal_hide_staff_release" ||
      rpc.proname === "portal_record_staff_release_guide_open" ||
      rpc.proname === "portal_record_staff_release_dismiss"
    ) {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("from public.staff_profiles") &&
          definition.includes("and active") &&
          definition.includes("and onboarded_at is not null") &&
          definition.includes("for update") &&
          definition.includes("portal_release_states") &&
          definition.includes("release_id"),
        `${rpc.proname} must authorize from a locked active onboarded staff profile and scope by release`,
      );
    }
    if (rpc.proname === "portal_open_staff_release") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("on conflict") &&
          definition.includes("view_count = view_count + 1") &&
          definition.includes("'staff.release_open'") &&
          definition.includes("'staff.release_view'"),
        "portal_open_staff_release must atomically distinguish first-open from repeat-view telemetry",
      );
    }
    if (rpc.proname === "portal_record_staff_release_guide_open") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("guide_open_count = guide_open_count + 1") &&
          definition.includes("guide_opened_at = coalesce(guide_opened_at, v_event_at)") &&
          definition.includes("'staff.release_guide_open'"),
        "portal_record_staff_release_guide_open must preserve the first event and atomically count every guide open",
      );
    }
    if (rpc.proname === "portal_record_staff_release_dismiss") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("dismiss_count = dismiss_count + 1") &&
          definition.includes("'staff.release_dismiss'"),
        "portal_record_staff_release_dismiss must atomically count every dismiss",
      );
    }
    if (rpc.proname === "portal_run_data_lifecycle") {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("pg_advisory_xact_lock") &&
          definition.includes("for update skip locked") &&
          definition.includes("retention_hold_at is null") &&
          definition.includes("request.retention_delete") &&
          definition.includes("legacy_review_required") &&
          definition.includes("status = 'booked'"),
        "portal_run_data_lifecycle must serialize runs, lock candidates, exclude holds, and audit deletion",
      );
      assert(
        definition.includes("for update of request") &&
          definition.includes("private.portal_delete_expired_audits(") &&
          !definition.includes("delete from public.audit_log"),
        "portal_run_data_lifecycle must lock held requests and leave audit expiry to its definer",
      );
    }
    if (
      rpc.proname === "portal_preview_data_lifecycle" ||
      rpc.proname === "portal_run_data_lifecycle"
    ) {
      const definition = rpc.definition.toLowerCase();
      assert(
        definition.includes("record_handoff_at <= p_now - interval '1 year'") &&
          definition.includes("appointment_at <= p_now - interval '1 year'"),
        "Lifecycle preview and deletion must retain bookings until both confirmation and known appointment times are at least one year old",
      );
    }
  }

  await verifyAuditExpiry({ queryDatabase, accessToken, ref: config.ref });

  const retiredRpcRows = await queryDatabase({
    accessToken,
    ref: config.ref,
    query: `
      select
        p.proname,
        pg_catalog.pg_get_function_identity_arguments(p.oid) as identity_arguments
      from pg_catalog.pg_proc as p
      join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (${retiredRpcList});
    `,
  });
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
  console.log(
    `Verified ${target} migration: ${PHASE_C_MIGRATION.version}_${PHASE_C_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${ONBOARDING_MIGRATION.version}_${ONBOARDING_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PASSWORD_RESET_LOCK_MIGRATION.version}_${PASSWORD_RESET_LOCK_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${REVIEW_QR_RETIREMENT_MIGRATION.version}_${REVIEW_QR_RETIREMENT_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${SOFTWARE_REGISTRY_RETIREMENT_MIGRATION.version}_${SOFTWARE_REGISTRY_RETIREMENT_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PORTAL_TOUR_MIGRATION.version}_${PORTAL_TOUR_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${INTAKE_RATE_LIMIT_MIGRATION.version}_${INTAKE_RATE_LIMIT_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${DATA_LIFECYCLE_MIGRATION.version}_${DATA_LIFECYCLE_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${CALL_OUTCOME_MIGRATION.version}_${CALL_OUTCOME_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${AUDIT_PROVENANCE_MIGRATION.version}_${AUDIT_PROVENANCE_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${ANALYTICS_MIGRATION.version}_${ANALYTICS_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PORTAL_RELEASE_STATE_MIGRATION.version}_${PORTAL_RELEASE_STATE_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PORTAL_RELEASE_ENGAGEMENT_MIGRATION.version}_${PORTAL_RELEASE_ENGAGEMENT_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PORTAL_RELEASE_GUIDE_FIX_MIGRATION.version}_${PORTAL_RELEASE_GUIDE_FIX_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${CALL_OUTCOME_UNDO_MIGRATION.version}_${CALL_OUTCOME_UNDO_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${RECIPIENT_MUTATIONS_MIGRATION.version}_${RECIPIENT_MUTATIONS_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${APPOINTMENT_WORKFLOW_AUTHORITY_MIGRATION.version}_${APPOINTMENT_WORKFLOW_AUTHORITY_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${NEW_REQUEST_PRINT_PACKET_MIGRATION.version}_${NEW_REQUEST_PRINT_PACKET_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PRINT_PACKET_COALESCE_REPAIR_MIGRATION.version}_${PRINT_PACKET_COALESCE_REPAIR_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${PRINT_PACKET_RETURN_STATEMENT_FIX_MIGRATION.version}_${PRINT_PACKET_RETURN_STATEMENT_FIX_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${STAFF_REQUEST_CREATION_MIGRATION.version}_${STAFF_REQUEST_CREATION_MIGRATION.name}`,
  );
  console.log(
    `Verified ${target} migration: ${RECEIPT_SERVICE_GRANT_MIGRATION.version}_${RECEIPT_SERVICE_GRANT_MIGRATION.name}`,
  );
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
  await verifyCatalog({ target: "branch", queryDatabase: queryBranchDatabase, config });
  await verifyPreviewBehavior(config);
}

async function verifyProduction() {
  const config = productionConfig();
  await assertReadOnlySession(config);
  console.log("Verified prod session: supabase_read_only_user in a read-only transaction");
  await verifyCatalog({
    target: "prod",
    queryDatabase: queryProductionReadOnly,
    accessToken: config.accessToken,
    config,
  });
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
