/**
 * The rows a correctly migrated database returns to scripts/verify-schema.mjs, reduced to what the
 * verifier reads. A query no entry matches fails the run, so a new catalog check needs a row here.
 */
import { readdirSync } from "node:fs";

import {
  AUDIT_RPC_SOURCES,
  RPC_RESULTS,
  RPC_SIGNATURES,
  TABLES,
} from "../../../../scripts/verify-schema.mjs";

const migrations = readdirSync(new URL("../../../../supabase/migrations/", import.meta.url))
  .filter((file) => file.endsWith(".sql"))
  .map((file) => {
    const [, version, name] = /^(\d+)_(.+)\.sql$/.exec(file);
    return { version, name };
  });

const column = (column_name, data_type, is_nullable = "YES", column_default = null) => ({
  column_name,
  data_type,
  is_nullable,
  column_default,
});
const timestamp = "timestamp with time zone";

const releaseTokens = [
  "from public.staff_profiles and active and onboarded_at is not null for update",
  "portal_release_states release_id",
];
const lifecycleTokens = [
  "record_handoff_at <= p_now - interval '1 year'",
  "appointment_at <= p_now - interval '1 year'",
];

/** What each function body must contain, beyond the audit write added below. */
const RPC_BODIES = {
  portal_record_staff_password_reset: ["for update"],
  portal_check_intake_rate_limit: ["on conflict"],
  portal_record_analytics_event: ["on conflict"],
  portal_prepare_new_request_print_packet: [
    "packet as materialized snapshot as materialized where request.status = 'new'",
    "order by packet.created_at asc, packet.id asc coalesce( into v_packet",
    "'row_count', snapshot.row_count 'status_filter', 'new'",
  ],
  portal_log_call_outcome: [
    "for update request.call_outcome 'booked' 'scheduled_transferred' 'reached_follow_up'",
    "'voicemail' 'no_answer' 'wont_schedule' 'not_actionable' 'lifecycle' 'before' 'after'",
    "'sequence' a call-again time is required p_follow_up_at is null",
  ],
  portal_apply_request_command: [
    "for update p_expected_version idempotency_conflict request_command_receipts",
    "request_transitions interval '15 minutes' request.workflow_command record_contact_attempt",
    "record_contact_and_close contact_completed no_further_contact reopen_request set_call_again",
    "next_call_again_at is null v.follow_up_at is not null t.prior_snapshot migration_unconverted",
  ],
  portal_execute_request_command: [
    "for update request_command_receipts request_workflow_managed",
    "request_transition_id=p_transition_id portal_apply_request_command",
  ],
  portal_create_request_with_outbox: [
    "insert into public.requests insert into public.request_events",
    "insert into public.notification_outbox where active",
  ],
  portal_create_staff_request: [
    "pg_advisory_xact_lock staff_request_receipts extensions.digest insert into public.requests",
    "insert into public.request_events 'request.create' '{\"origin\":\"staff\"}'",
  ],
  portal_undo_call_outcome: [
    "for update '55000' 'call_outcome_undo' 'request.call_outcome_undo' is distinct from",
    "set status = 'undone' 'restored_lifecycle'",
  ],
  portal_update_recipient_label: ["for update recipients.label_update char_length btrim"],
  portal_add_notification_recipient: [
    "insert into public.notification_recipients recipients.add lower btrim char_length",
  ],
  portal_toggle_notification_recipient: ["for update recipients.toggle 'from' 'to'"],
  portal_remove_notification_recipient: [
    "for update delete from public.notification_recipients recipients.remove",
  ],
  portal_acknowledge_staff_release: releaseTokens,
  portal_hide_staff_release: releaseTokens,
  portal_open_staff_release: [
    ...releaseTokens,
    "on conflict view_count = view_count + 1 'staff.release_open' 'staff.release_view'",
  ],
  portal_record_staff_release_guide_open: [
    ...releaseTokens,
    "guide_open_count = guide_open_count + 1 'staff.release_guide_open'",
    "guide_opened_at = coalesce(guide_opened_at, v_event_at)",
  ],
  portal_record_staff_release_dismiss: [
    ...releaseTokens,
    "dismiss_count = dismiss_count + 1 'staff.release_dismiss'",
  ],
  portal_preview_data_lifecycle: lifecycleTokens,
  portal_run_data_lifecycle: [
    ...lifecycleTokens,
    "pg_advisory_xact_lock for update skip locked retention_hold_at is null",
    "request.retention_delete legacy_review_required status = 'booked' for update of request",
    "private.portal_delete_expired_audits(",
  ],
};

function rpcRow(proname) {
  const source = AUDIT_RPC_SOURCES[proname];
  const audit = source
    ? [`insert into public.audit_log (source, correlation_id, detail) values ('${source}')`]
    : [];
  return {
    proname,
    identity_arguments: RPC_SIGNATURES[proname],
    result_type: RPC_RESULTS[proname],
    definition: [...(RPC_BODIES[proname] ?? []), ...audit].join("\n"),
    prosecdef: false,
    config: 'search_path=""',
    anon_execute: false,
    authenticated_execute: false,
    service_execute: true,
  };
}

const APPEND_ONLY = new Set([
  "audit_log",
  "clinical_command_receipts",
  "patient_billing_entries",
  "patient_billing_receipts",
  "patient_clinical_revisions",
  "patient_command_receipts",
  "patient_revisions",
  "scheduling_changes",
  "scheduling_command_receipts",
  "staff_request_receipts",
]);

const privilegeRows = TABLES.map((table_name) => ({
  table_name,
  anon_select: false,
  anon_insert: false,
  anon_update: false,
  anon_delete: false,
  authenticated_select: false,
  authenticated_insert: false,
  authenticated_update: false,
  authenticated_delete: false,
  anon_column_select: false,
  authenticated_column_select: false,
  service_select: true,
  service_insert: true,
  service_update: !APPEND_ONLY.has(table_name) && table_name !== "patient_request_links",
  service_delete: !APPEND_ONLY.has(table_name),
  service_truncate: false,
}));

const privateTable = {
  relpersistence: "p",
  relrowsecurity: true,
  anon_select: false,
  authenticated_select: false,
  service_select: true,
  service_insert: true,
  service_update: true,
  service_delete: true,
};

const check = (conname, definition) => ({ conname, contype: "c", definition });
const foreignKey = (columns, target, action = "") => ({
  contype: "f",
  definition: `FOREIGN KEY (${columns}) REFERENCES ${target} ${action}`,
});

/** Text that identifies one verifier query, and the rows it returns. The first match answers. */
export const CATALOG_ANSWERS = [
  ["'transaction_read_only'", [{ role_name: "supabase_read_only_user", read_only: "on" }]],
  [
    "auth_account_usable",
    [
      {
        role: "admin",
        active: true,
        onboarded: true,
        auth_account_usable: true,
        admin_tour_finished: true,
        active_recipients: 1,
      },
    ],
  ],
  ["delete from public.audit_log", [{ id: "fictional-audit-row" }]],
  ["supabase_migrations.schema_migrations", migrations],
  ["column_name = 'onboarded_at'", [column("onboarded_at", timestamp)]],
  ["column_name = 'portal_tour_dismissed_at'", []],
  [
    "table_name = 'staff_tours'",
    ["staff_user_id", "tour", "status", "recorded_at"].map((name) => column(name, "text", "NO")),
  ],
  [
    "conrelid = 'public.staff_tours'",
    [
      check("staff_tours_pkey", "PRIMARY KEY (staff_user_id, tour)"),
      check("staff_tours_staff_user_id_fkey", "ON DELETE CASCADE"),
      check("staff_tours_tour_valid", "'front_desk' 'admin'"),
      check("staff_tours_status_valid", "'pending' 'finished' 'skipped'"),
    ],
  ],
  [
    "c.relname = 'staff_tours'",
    [
      {
        relrowsecurity: true,
        anon_select: false,
        authenticated_select: false,
        authenticated_insert: false,
        service_select: true,
        service_insert: true,
      },
    ],
  ],
  ["column_name = 'request_location'", [column("request_location", "text")]],
  [
    "table_name = 'portal_release_states'",
    [
      column("staff_user_id", "uuid", "NO"),
      column("release_id", "text", "NO"),
      column("first_opened_at", timestamp, "NO"),
      column("acknowledged_at", timestamp),
      column("hidden_at", timestamp),
      column("last_viewed_at", timestamp, "NO"),
      column("view_count", "integer", "NO", "1"),
      column("guide_opened_at", timestamp),
      column("last_guide_opened_at", timestamp),
      column("guide_open_count", "integer", "NO", "0"),
      column("last_dismissed_at", timestamp),
      column("dismiss_count", "integer", "NO", "0"),
    ],
  ],
  [
    "conrelid = 'public.portal_release_states'",
    [
      {
        conname: "portal_release_states_pkey",
        contype: "p",
        definition: "PRIMARY KEY (staff_user_id, release_id)",
      },
      check("portal_release_states_release_id_valid", "btrim(release_id) 80"),
      check("portal_release_states_view_count_valid", "view_count <= 2147483647"),
      check("portal_release_states_view_timestamps_valid", "last_viewed_at"),
      check("portal_release_states_guide_engagement_valid", "guide_open_count"),
      check("portal_release_states_dismiss_engagement_valid", "dismiss_count"),
    ],
  ],
  ["information_schema.tables where table_schema = 'public' and table_name in ('registry_", []],
  ["from information_schema.tables", TABLES.map((table_name) => ({ table_name }))],
  [
    "table_name = 'requests'",
    [
      column("closed_at", timestamp),
      column("closure_disposition", "text"),
      column("closure_provenance", "text"),
      column("closure_reason", "text"),
      column("follow_up_at", timestamp),
      column("legacy_review_required", "boolean", "NO", "false"),
      column("record_handoff_at", timestamp),
      column("retention_hold_at", timestamp),
      column("retention_hold_by", "text"),
      column("retention_hold_reason", "text"),
      column("version", "bigint", "NO", "1"),
    ],
  ],
  ["table_name = 'audit_log'", [column("correlation_id", "uuid"), column("source", "text")]],
  [
    "conname = 'audit_log_source_valid'",
    [check("audit_log_source_valid", "'staff' 'system' 'acceptance'")],
  ],
  [
    "conrelid = 'public.requests'",
    [
      check("requests_closure_disposition_valid", ""),
      check("requests_closure_reason_valid", ""),
      check("requests_email_length", ""),
      check("requests_name_length", ""),
      check("requests_phone_length", ""),
      check("requests_retention_hold_state_valid", ""),
      check("requests_status_valid", "'booked'"),
      check("requests_workflow_shape_valid", "legacy_review_required closure_reason"),
    ],
  ],
  [
    "request_transitions_call_again_at_valid",
    [
      {
        ...column("call_again_at", timestamp),
        convalidated: false,
        definition: "reopen_request set_call_again call_again_at IS NOT NULL",
      },
    ],
  ],
  [
    "request_transitions_command_check",
    [check("request_transitions_command_check", "set_call_again record_contact_and_close")],
  ],
  ["c.relname = 'intake_rate_limits'", [privateTable]],
  ["c.relname = 'analytics_daily'", [privateTable]],
  [
    "conname = 'analytics_daily_event_valid'",
    [
      check(
        "analytics_daily_event_valid",
        "'page_view' 'form_throttled' 'cta_tap_hushforms' 'chooser_kept_current' 'doc_request_by_text'",
      ),
    ],
  ],
  ["not c.relrowsecurity", []],
  ["from pg_policies", []],
  ["as service_truncate", privilegeRows],
  [
    "conrelid = 'public.appointments'",
    [
      {
        conname: "appointments_provider_no_overlap",
        contype: "x",
        definition:
          "provider_id WITH =, tstzrange(reserved_from, reserved_until, '[)'::text) WITH && status <> 'cancelled'::text",
      },
      {
        conname: "appointments_patient_no_overlap",
        contype: "x",
        definition:
          "patient_id WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH && status <> 'cancelled'::text",
      },
      foreignKey(
        "source_request_id, patient_id",
        "public.patient_request_links(request_id, patient_id)",
        "ON DELETE SET NULL (source_request_id)",
      ),
    ],
  ],
  [
    "'appointments_preserve_patient'",
    [
      {
        definition:
          "BEFORE UPDATE OF patient_id, request_workflow_managed EXECUTE FUNCTION portal_preserve_appointment_patient()",
      },
    ],
  ],
  [
    "'requests_appointment_consistent'",
    ["requests_appointment_consistent", "appointments_request_consistent"].map((tgname) => ({
      tgname,
      tgdeferrable: true,
      tginitdeferred: true,
      definition: "EXECUTE FUNCTION portal_check_request_appointment()",
    })),
  ],
  [
    "conrelid = 'public.patient_billing_entries'",
    [
      foreignKey("appointment_id, patient_id", "appointments(id, patient_id)"),
      foreignKey("source_entry_id, patient_id", "patient_billing_entries(id, patient_id)"),
      { contype: "u", definition: "UNIQUE (patient_id, version)" },
    ],
  ],
  [
    "conrelid = 'public.patient_clinical_records'",
    [
      foreignKey(
        "appointment_id, patient_id",
        "appointments(id, patient_id)",
        "ON DELETE RESTRICT",
      ),
      foreignKey(
        "amends_id, patient_id",
        "patient_clinical_records(id, patient_id)",
        "ON DELETE RESTRICT",
      ),
    ],
  ],
  [
    "'patient_clinical_records_preserve'",
    [{ definition: "BEFORE UPDATE EXECUTE FUNCTION portal_preserve_clinical_record()" }],
  ],
  [
    "r.rolname = 'audit_retention'",
    [
      {
        rolcanlogin: false,
        rolsuper: false,
        rolbypassrls: true,
        rolcreaterole: false,
        rolcreatedb: false,
        rolreplication: false,
        member_of: 0,
        app_member: false,
        relations_owned: 0,
        table_grants: "public.audit_log DELETE,public.audit_log INSERT",
        column_grants:
          "public.audit_log.at SELECT,public.audit_log.entity SELECT,public.audit_log.entity_id SELECT,public.requests.id SELECT,public.requests.retention_hold_at SELECT",
        schema_grants: "public USAGE",
      },
    ],
  ],
  [
    "p.proname = 'portal_delete_expired_audits'",
    [
      {
        prosecdef: true,
        owner: "audit_retention",
        identity_arguments:
          "p_actor_email text, p_now timestamp with time zone, p_correlation_id uuid",
        result_type: "integer",
        config: 'search_path=""',
        public_execute: false,
        anon_execute: false,
        authenticated_execute: false,
        service_execute: true,
        definition: [
          "statement_timestamp row_security_active('public.audit_log')",
          "row_security_active('public.requests') audit.at <= p_now - interval '6 years'",
          "retention_hold_at is not null 'audit.retention_delete'",
          "insert into public.audit_log (source, correlation_id, detail) values ('system')",
        ].join("\n"),
      },
    ],
  ],
  ["p.proname in ('portal_create_registry_asset'", []],
  ["p.proname in (", Object.keys(RPC_SIGNATURES).sort().map(rpcRow)],
];
