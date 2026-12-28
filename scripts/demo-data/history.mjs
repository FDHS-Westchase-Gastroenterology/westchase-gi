/* Turns a generated dataset into everything the former portal would have kept about it: every
   column of every table, and the history its commands wrote beside the rows. The result is what
   an export of that portal holds, so demo data reaches Medplum through the same importer as the
   practice's own records. */
import { createHash } from "node:crypto";

/** Repeatable ids for rows the generator has no use for. */
function idFor(...name) {
  const hex = createHash("sha256").update(name.join("\0")).digest("hex");
  const variant = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** What each table holds where the generator says nothing. */
const COLUMNS = {
  scheduling_locations: { details_version: 1 },
  scheduling_providers: { profile_version: 1, hours_version: 1, types_version: 1 },
  appointment_types: { archived_at: null },
  provider_hours: { valid_to: null, follows_office: false },
  patients: { archived_at: null, search_text: null },
  requests: {
    closure_disposition: null,
    closure_provenance: null,
    legacy_review_required: false,
    retention_hold_at: null,
    retention_hold_by: null,
    retention_hold_reason: null,
  },
  request_transitions: { reason_code: null, compensates_transition_id: null, call_again_at: null },
  request_events: { recipient: null, provider_message_id: null },
  patient_clinical_records: {
    document_source: null,
    document_reference: null,
    document_sha256: null,
    amends_id: null,
    amends_version: null,
    error_reason: null,
  },
  patient_billing_entries: { external_reference: null, source_entry_id: null },
};

/** Tables demo data leaves empty. */
const EMPTY = [
  "analytics_daily",
  "clinical_command_receipts",
  "notification_outbox",
  "notification_recipients",
  "patient_billing_receipts",
  "patient_command_receipts",
  "portal_release_states",
  "request_command_receipts",
  "scheduling_command_receipts",
  "staff_request_receipts",
  "staff_schedule_preferences",
];

const byText = (field) => (a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0);

/** An office or a provider with their hours and days, as a change to the settings recorded them. */
function settingsRecord(tables, entity, id) {
  if (entity === "location") {
    return {
      ...tables.scheduling_locations.find((row) => row.id === id),
      hours: tables.location_hours
        .filter((row) => row.location_id === id)
        .map((row) => ({
          weekday: row.weekday,
          openMinute: row.open_minute,
          closeMinute: row.close_minute,
        })),
      closures: tables.location_closures
        .filter((row) => row.location_id === id)
        .toSorted(byText("closed_on"))
        .map((row) => ({ id: row.id, closedOn: row.closed_on, note: row.note })),
    };
  }
  return {
    provider: tables.scheduling_providers.find((row) => row.id === id),
    hours: tables.provider_hours
      .filter((row) => row.provider_id === id)
      .map((row) => ({
        id: row.id,
        locationId: row.location_id,
        weekday: row.weekday,
        openMinute: row.open_minute,
        closeMinute: row.close_minute,
        validFrom: row.valid_from,
        validTo: row.valid_to,
      })),
    exceptions: tables.provider_time_exceptions
      .filter((row) => row.provider_id === id)
      .map((row) => ({
        id: row.id,
        locationId: row.location_id,
        kind: row.kind,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        reason: row.reason,
      })),
    typeIds: tables.appointment_type_providers
      .filter((row) => row.provider_id === id)
      .map((row) => row.appointment_type_id)
      .toSorted(),
  };
}

const NO_CHANGE = {
  appointment_id: null,
  provider_id: null,
  location_id: null,
  appointment_type_id: null,
  compensates_change_id: null,
  request_id: null,
  request_before: null,
  request_after_version: null,
  request_transition_id: null,
};

/** Each change to a visit, with the visit as it stood before and after. */
function visitChanges(tables, steps) {
  const visits = new Map(tables.appointments.map((row) => [row.id, row]));
  const idOf = (step, version) => idFor("visit-change", step.appointment_id, version);
  const stands = new Map();
  return steps.map(({ patch, ...step }) => {
    const before = stands.get(step.appointment_id) ?? null;
    const after = { ...visits.get(step.appointment_id), ...patch };
    stands.set(step.appointment_id, after);
    return {
      ...NO_CHANGE,
      ...step,
      id: idOf(step, step.version),
      entity: "appointment",
      entity_id: step.appointment_id,
      before_record: before,
      after_record: after,
      // An undo takes back the change just before it.
      compensates_change_id: step.command === "undo" ? idOf(step, step.version - 1) : null,
    };
  });
}

/** Each change to the settings: afterwards the record is what it is now, and before it lacked the
    added item and had the version before. */
function settingsChanges(tables, changes) {
  return changes.map((change) => {
    const { entity, entity_id: id, item_id: itemId, before_patch: patch } = change;
    const after = settingsRecord(tables, entity, id);
    const without = (list) => list.filter((item) => item.id !== itemId);
    const before =
      entity === "provider"
        ? {
            ...after,
            provider: { ...after.provider, ...patch },
            exceptions: without(after.exceptions),
          }
        : { ...after, ...patch, closures: without(after.closures) };
    return {
      ...NO_CHANGE,
      id: idFor("settings-change", entity, id, patch.version),
      entity,
      entity_id: id,
      [`${entity}_id`]: id,
      version: patch.version + 1,
      command: change.command,
      before_record: before,
      after_record: after,
      actor_id: change.actor_id,
      actor_email: change.actor_email,
      occurred_at: change.occurred_at,
    };
  });
}

function clinicalRevisions(tables) {
  return tables.patient_clinical_records.flatMap((row) => {
    const draft = {
      ...row,
      status: "draft",
      version: 1,
      signed_by: null,
      signed_by_email: null,
      signed_at: null,
      updated_at: row.created_at,
    };
    const revision = (version, command, before, after, at) => ({
      id: idFor("clinical-revision", row.id, version),
      record_id: row.id,
      version,
      command,
      before_record: before,
      after_record: after,
      actor_id: row.author_id,
      actor_email: row.author_email,
      occurred_at: at,
    });
    return [
      revision(1, "create", null, draft, row.created_at),
      ...(row.status === "signed" ? [revision(2, "sign", draft, row, row.signed_at)] : []),
    ];
  });
}

/** The audit row every command wrote. */
function auditLog(tables, history) {
  const emails = new Map(tables.staff_profiles.map((row) => [row.user_id, row.email]));
  const entry = (actor, action, entity, id, detail, at) => ({
    id: idFor("audit", action, entity, id ?? actor, at, detail.version ?? detail.entry_id ?? ""),
    actor_email: actor,
    action,
    entity,
    entity_id: id,
    detail,
    at,
    source: "staff",
    correlation_id: idFor("correlation", action, id ?? actor, at),
    created_at: at,
    updated_at: at,
  });
  /** The requests still new when a packet was printed, oldest first. */
  const stillNewAt = (at) =>
    tables.requests
      .filter(
        (row) =>
          Date.parse(row.created_at) < Date.parse(at) &&
          !tables.request_transitions.some(
            (move) =>
              move.request_id === row.id &&
              move.from_state === "new" &&
              Date.parse(move.occurred_at) <= Date.parse(at),
          ),
      )
      .toSorted((a, b) => byText("created_at")(a, b) || byText("id")(a, b))
      .map((row) => row.id);

  return [
    ...tables.clinical_signers.map((row) =>
      entry(
        emails.get(row.configured_by),
        "clinical.signer_permission_changed",
        "clinical_signers",
        row.user_id,
        { enabled: row.enabled, version: row.version },
        row.configured_at,
      ),
    ),
    ...tables.patient_revisions.map((row) =>
      entry(
        row.actor_email,
        `patient.${row.command}`,
        "patients",
        row.patient_id,
        { version: row.version, request_id: row.request_id },
        row.occurred_at,
      ),
    ),
    ...history.staffRequests.map((row) =>
      entry(
        row.creator_email,
        "request.create",
        "requests",
        row.id,
        { origin: "staff" },
        row.created_at,
      ),
    ),
    ...tables.request_transitions.map((row) =>
      entry(
        row.actor_email,
        "request.workflow_command",
        "requests",
        row.request_id,
        {
          command: row.command,
          from: row.from_state,
          to: row.to_state,
          resulting_version: row.resulting_version,
        },
        row.occurred_at,
      ),
    ),
    ...tables.request_events
      .filter((row) => row.type === "note")
      .map((row) =>
        entry(
          row.meta.author_email,
          "request.note",
          "requests",
          row.request_id,
          { length: row.meta.text.length },
          row.created_at,
        ),
      ),
    ...tables.scheduling_changes.map((row) =>
      row.entity === "appointment"
        ? entry(
            row.actor_email,
            `appointment.${row.command}`,
            "appointments",
            row.entity_id,
            {
              version: row.version,
              status: row.after_record.status,
              compensates_change_id: row.compensates_change_id,
            },
            row.occurred_at,
          )
        : entry(
            row.actor_email,
            `scheduling.${row.command}`,
            "scheduling",
            row.entity_id,
            { entity: row.entity, version: row.version },
            row.occurred_at,
          ),
    ),
    ...history.printPackets.flatMap(({ actor_email: actor, at }) => {
      const ids = stillNewAt(at);
      const detail = { row_count: ids.length, status_filter: "new", request_ids: ids };
      return ids.length === 0
        ? []
        : [entry(actor, "requests.print_new", "requests", null, detail, at)];
    }),
    ...history.signIns.map((row) =>
      entry(row.email, "auth.sign_in", "staff", row.user_id, {}, row.at),
    ),
    ...tables.patient_clinical_revisions.map((row) =>
      entry(
        row.actor_email,
        `clinical.${row.command}`,
        "patient_clinical_records",
        row.record_id,
        {
          version: row.version,
          status: row.after_record.status,
          amends_id: row.after_record.amends_id,
        },
        row.occurred_at,
      ),
    ),
    ...tables.patient_billing_entries.map((row) =>
      entry(
        row.actor_email,
        `billing.${row.kind}`,
        "patient_billing",
        row.patient_id,
        { entry_id: row.id, version: row.version },
        row.occurred_at,
      ),
    ),
  ];
}

/** Every table of an export, by name. */
export function exportTables({ rows, history, staff, meta }) {
  const { operator } = staff;
  const setup = rows.staff_profiles[0]?.created_at ?? meta.now;
  const tables = Object.fromEntries([
    ...EMPTY.map((name) => [name, []]),
    ...Object.entries(rows).map(([name, list]) => [
      name,
      list.map((row) => ({ ...COLUMNS[name], ...row })),
    ]),
  ]);
  tables.staff_profiles = [
    {
      user_id: operator.id,
      email: operator.email,
      display_name: operator.name ?? "Front Desk",
      role: "admin",
      active: true,
      created_at: setup,
      updated_at: setup,
      onboarded_at: setup,
    },
    ...tables.staff_profiles,
  ].map((row) => ({ id: idFor("staff-profile", row.user_id), ...row }));
  tables.scheduling_practice = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      booking_interval_minutes: 60,
      version: 1,
      updated_at: setup,
      updated_by: null,
    },
  ];
  tables.patient_revisions = tables.patients.map(({ search_text: _search, ...row }) => ({
    id: idFor("patient-revision", row.id, 1),
    patient_id: row.id,
    version: 1,
    command: "create",
    before_record: null,
    after_record: row,
    request_id:
      history.patientRequests.find(({ patient_id: id }) => id === row.id)?.request_id ?? null,
    actor_id: row.created_by,
    actor_email: tables.staff_profiles.find(({ user_id: id }) => id === row.created_by).email,
    occurred_at: row.created_at,
  }));
  tables.scheduling_changes = [
    ...visitChanges(tables, history.appointmentSteps),
    ...settingsChanges(tables, history.settingsChanges),
  ];
  tables.patient_clinical_revisions = clinicalRevisions(tables);
  tables.audit_log = auditLog(tables, history);
  return tables;
}
