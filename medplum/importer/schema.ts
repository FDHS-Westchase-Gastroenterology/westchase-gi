import { z } from "zod";

import { entryKindSchema, paymentMethodSchema } from "@/domains/billing/contract";
import { patientRevisionCommandSchema } from "@/domains/patients/contract";
import { CLOSURE_REASONS, WORKFLOW_COMMAND_KINDS } from "@/domains/requests/contract/workflow";
import { appointmentTypeIconSchema } from "@/domains/scheduling/contract/commands";
import { TIME_OFF_REASONS } from "@/domains/scheduling/contract/settings-contracts";
import { jsonSchema } from "@/platform/json";

/* The tables of the former portal, as `to_jsonb` prints their rows. A column this file does not
   know, or one that is missing, stops the import: nothing is ever dropped without anybody
   deciding so. Times come out in the form the portal keeps them in. */

const iso = (value: string) => new Date(value).toISOString();
/** A time in any form PostgreSQL prints, in the form the portal keeps. */
export const instant = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)))
  .transform(iso);
const id = z.uuid();
const count = z.int().nonnegative();
const version = z.int().positive();
const optional = {
  text: z.string().nullable(),
  id: id.nullable(),
  at: instant.nullable(),
  date: z.iso.date().nullable(),
};
const written = { created_at: instant, updated_at: instant };
const authored = { created_by: id, updated_by: id, ...written };
const author = { actor_id: id, actor_email: z.string() };
const record = z.record(z.string(), jsonSchema);
const weekdaySpan = { weekday: z.int().min(0).max(6), open_minute: count, close_minute: count };
const timing = {
  duration_minutes: z.int().positive(),
  buffer_before_minutes: count,
  buffer_after_minutes: count,
};
const revisionBase = {
  id,
  version,
  before_record: record.nullable(),
  after_record: record,
  ...author,
  occurred_at: instant,
};
const receiptBase = {
  idempotency_key: z.string(),
  actor_id: id,
  fingerprint: z.string(),
  result: jsonSchema,
  created_at: instant,
};

export const requestState = z.enum(["new", "contacted", "booked", "closed"]);

export const TABLES = {
  staff_profiles: z.strictObject({
    id,
    user_id: id,
    email: z.string(),
    display_name: z.string(),
    role: z.enum(["admin", "staff"]),
    active: z.boolean(),
    onboarded_at: optional.at,
    ...written,
  }),
  staff_tours: z.strictObject({
    staff_user_id: id,
    tour: z.enum(["front_desk", "admin"]),
    status: z.enum(["pending", "finished", "skipped"]),
    recorded_at: instant,
  }),
  staff_schedule_preferences: z.strictObject({
    staff_user_id: id,
    week_provider_id: optional.id,
    updated_at: instant,
  }),
  portal_release_states: z.strictObject({
    staff_user_id: id,
    release_id: z.string(),
    first_opened_at: instant,
    acknowledged_at: optional.at,
    hidden_at: optional.at,
    last_viewed_at: instant,
    view_count: count,
    guide_opened_at: optional.at,
    last_guide_opened_at: optional.at,
    guide_open_count: count,
    last_dismissed_at: optional.at,
    dismiss_count: count,
  }),
  scheduling_practice: z.strictObject({
    id,
    booking_interval_minutes: z.int().positive(),
    version,
    updated_at: instant,
    updated_by: optional.id,
  }),
  scheduling_locations: z.strictObject({
    id,
    name: z.string(),
    active: z.boolean(),
    version,
    request_location: z.enum(["tampa", "lutz"]).nullable(),
    street: optional.text,
    city: optional.text,
    region: optional.text,
    postal: optional.text,
    maps_query: optional.text,
    details_version: version,
    ...authored,
  }),
  location_hours: z.strictObject({ location_id: id, ...weekdaySpan }),
  location_closures: z.strictObject({
    id,
    location_id: id,
    closed_on: z.iso.date(),
    note: optional.text,
    created_at: instant,
    created_by: id,
  }),
  appointment_types: z.strictObject({
    id,
    name: z.string(),
    description: optional.text,
    icon: appointmentTypeIconSchema,
    ...timing,
    active: z.boolean(),
    archived_at: optional.at,
    sort_order: z.int(),
    version,
    ...authored,
  }),
  scheduling_providers: z.strictObject({
    id,
    name: z.string(),
    credentials: optional.text,
    active: z.boolean(),
    bookable: z.boolean(),
    sort_order: z.int(),
    version,
    profile_version: version,
    hours_version: version,
    types_version: version,
    ...authored,
  }),
  appointment_type_providers: z.strictObject({ appointment_type_id: id, provider_id: id }),
  provider_hours: z.strictObject({
    id,
    provider_id: id,
    location_id: id,
    ...weekdaySpan,
    valid_from: z.iso.date(),
    valid_to: optional.date,
    follows_office: z.boolean(),
  }),
  provider_time_exceptions: z.strictObject({
    id,
    provider_id: id,
    location_id: optional.id,
    kind: z.enum(["available", "unavailable"]),
    starts_at: instant,
    ends_at: instant,
    reason: z.enum(TIME_OFF_REASONS).nullable(),
  }),
  notification_recipients: z.strictObject({
    id,
    email: z.string(),
    label: optional.text,
    active: z.boolean(),
    ...written,
  }),
  requests: z.strictObject({
    id,
    name: z.string(),
    phone: z.string(),
    email: optional.text,
    location: z.enum(["any", "tampa", "lutz"]),
    preferred_time: z.enum(["any", "morning", "afternoon"]),
    message: optional.text,
    locale: z.enum(["en", "es", "vi", "ko", "ar"]),
    source_path: z.string(),
    status: requestState,
    version,
    follow_up_at: optional.at,
    record_handoff_at: optional.at,
    appointment_at: optional.at,
    closed_at: optional.at,
    closure_reason: z.enum(CLOSURE_REASONS).nullable(),
    closure_disposition: optional.text,
    closure_provenance: optional.text,
    legacy_review_required: z.boolean(),
    retention_hold_at: optional.at,
    retention_hold_by: optional.text,
    retention_hold_reason: optional.text,
    ...written,
  }),
  request_transitions: z.strictObject({
    id,
    request_id: id,
    from_state: requestState,
    to_state: requestState,
    command: z.enum(WORKFLOW_COMMAND_KINDS),
    actor_email: z.string(),
    resulting_version: version,
    idempotency_key: z.string(),
    occurred_at: instant,
    reason_code: optional.text,
    compensates_transition_id: optional.id,
    provenance: z.enum(["staff", "migration", "legacy_review"]),
    prior_snapshot: record,
    call_again_at: optional.at,
    appointment_at: optional.at,
  }),
  request_events: z.strictObject({
    id,
    request_id: id,
    type: z.string(),
    recipient: optional.text,
    provider_message_id: optional.text,
    status: z.string(),
    meta: record,
    ...written,
  }),
  request_command_receipts: z.strictObject({
    id,
    request_id: id,
    idempotency_key: z.string(),
    fingerprint: z.string(),
    result: jsonSchema,
    created_at: instant,
  }),
  staff_request_receipts: z.strictObject({
    idempotency_key: z.string(),
    actor_email: z.string(),
    payload_fingerprint: z.string(),
    request_id: id,
    created_at: instant,
  }),
  notification_outbox: z.strictObject({
    id,
    request_id: id,
    kind: z.string(),
    recipient_id: id,
    delivery_key: z.string(),
    status: z.enum(["pending", "processing", "delivered", "failed", "retry_pending", "exhausted"]),
    attempts: count,
    available_at: instant,
    lease_until: optional.at,
    normalized_outcome: optional.text,
    delivered_at: optional.at,
    ...written,
  }),
  patients: z.strictObject({
    id,
    name: z.string(),
    date_of_birth: optional.date,
    phone: optional.text,
    email: optional.text,
    archived_at: optional.at,
    version,
    search_text: optional.text,
    ...authored,
  }),
  patient_revisions: z.strictObject({
    ...revisionBase,
    patient_id: id,
    command: patientRevisionCommandSchema,
    request_id: optional.id,
  }),
  patient_request_links: z.strictObject({
    request_id: id,
    patient_id: id,
    linked_at: instant,
    linked_by: id,
  }),
  patient_command_receipts: z.strictObject({ ...receiptBase, patient_id: id }),
  appointments: z.strictObject({
    id,
    patient_id: id,
    provider_id: id,
    location_id: id,
    appointment_type_id: id,
    source_request_id: optional.id,
    starts_at: instant,
    ends_at: instant,
    ...timing,
    reserved_from: instant,
    reserved_until: instant,
    status: z.enum(["scheduled", "checked_in", "completed", "no_show", "cancelled"]),
    reason: optional.text,
    version,
    request_workflow_managed: z.boolean(),
    ...authored,
  }),
  scheduling_changes: z.strictObject({
    ...revisionBase,
    entity: z.enum(["provider", "location", "appointment_type", "appointment", "practice"]),
    entity_id: id,
    appointment_id: optional.id,
    provider_id: optional.id,
    location_id: optional.id,
    appointment_type_id: optional.id,
    command: z.string(),
    compensates_change_id: optional.id,
    request_id: optional.id,
    request_before: record.nullable(),
    request_after_version: version.nullable(),
    request_transition_id: optional.id,
  }),
  scheduling_command_receipts: z.strictObject({ ...receiptBase, change_id: id }),
  patient_clinical_records: z.strictObject({
    id,
    patient_id: id,
    appointment_id: optional.id,
    record_kind: z.enum(["note", "document_reference"]),
    title: z.string(),
    service_date: optional.date,
    note_text: optional.text,
    document_source: optional.text,
    document_reference: optional.text,
    document_sha256: optional.text,
    status: z.enum(["draft", "signed", "entered_in_error"]),
    amends_id: optional.id,
    amends_version: version.nullable(),
    version,
    author_id: id,
    author_email: z.string(),
    signed_by: optional.id,
    signed_by_email: optional.text,
    signed_at: optional.at,
    error_reason: optional.text,
    updated_by: id,
    ...written,
  }),
  patient_clinical_revisions: z.strictObject({
    ...revisionBase,
    record_id: id,
    command: z.enum(["create", "update_draft", "sign", "amend", "enter_in_error"]),
  }),
  clinical_signers: z.strictObject({
    user_id: id,
    enabled: z.boolean(),
    version,
    configured_by: id,
    configured_at: instant,
  }),
  clinical_command_receipts: z.strictObject({
    ...receiptBase,
    record_id: optional.id,
    signer_user_id: optional.id,
    command: z.string(),
  }),
  patient_billing_accounts: z.strictObject({
    patient_id: id,
    currency: z.literal("USD"),
    balance_cents: z.int(),
    version: count,
    ...written,
  }),
  patient_billing_entries: z.strictObject({
    id,
    patient_id: id,
    appointment_id: optional.id,
    kind: entryKindSchema,
    amount_cents: z.int(),
    resulting_balance_cents: z.int(),
    version,
    description: z.string(),
    service_date: optional.date,
    payment_method: paymentMethodSchema.nullable(),
    external_reference: optional.text,
    source_entry_id: optional.id,
    ...author,
    occurred_at: instant,
  }),
  patient_billing_receipts: z.strictObject({ ...receiptBase, patient_id: id, entry_id: id }),
  audit_log: z.strictObject({
    id,
    actor_email: z.string(),
    action: z.string(),
    entity: z.string(),
    entity_id: optional.id,
    detail: record,
    at: instant,
    source: optional.text,
    correlation_id: optional.id,
    ...written,
  }),
  analytics_daily: z.strictObject({
    day: z.iso.date(),
    event: z.string(),
    route_template: z.string(),
    locale: z.string(),
    device_class: z.string(),
    count,
  }),
} as const;

export type TableName = keyof typeof TABLES;
export type Row<Name extends TableName> = Readonly<z.output<(typeof TABLES)[Name]>>;

export const isTableName = (name: string): name is TableName => Object.hasOwn(TABLES, name);
export const TABLE_NAMES: readonly TableName[] = Object.keys(TABLES).filter((name) =>
  isTableName(name),
);

/** What is left behind, and why. Everything else the former portal kept is moved. */
export const LEFT_BEHIND: ReadonlyMap<string, string> = new Map([
  ["intake_rate_limits", "counts of the last minutes, which mean nothing after the move"],
]);
