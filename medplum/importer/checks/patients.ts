import { readLedger } from "@/domains/billing/server/ledger";
import type { ClinicalContent } from "@/domains/clinical/contract";
import { fromDocument } from "@/domains/clinical/server/clinical-record";
import { readSignerGrants } from "@/domains/clinical/server/signers";
import { fromPatient } from "@/domains/patients/server/patient-record";
import { spanOf } from "@/domains/scheduling/server/records/calendar-slots";
import { fromAppointment } from "@/domains/scheduling/server/records/visit-record";
import { asJsonString } from "@/platform/json";
import type { Json, JsonObject } from "@/platform/json";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { ResourceOf, Stored } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";
import { isoAt } from "@/platform/time/practice-clock";

import { byId, compare, inOneOrder, none } from "../compare";
import type { Finding } from "../compare";
import { inSteps } from "../engine";
import type { Move } from "../engine";

/* Patients and what hangs on them: their visits, clinical records and ledgers. */

async function readEach<Item>(
  ids: readonly string[],
  read: (id: string) => Promise<Item>,
): Promise<ReadonlyMap<string, Item>> {
  const found = new Map<string, Item>();
  for (const some of inSteps(ids, 20)) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const items = await Promise.all(some.map(async (id) => [id, await read(id)] as const));
    for (const [id, item] of items) found.set(id, item);
  }
  return found;
}

const chainOf = (versions: readonly Json[]): Json => {
  const chain = inOneOrder(versions);
  return Array.isArray(chain) ? [...new Set<Json>(chain)] : chain;
};

const readHistoryChains = async <
  Type extends "Appointment" | "DocumentReference" | "Patient",
  Parsed,
>(
  reader: FhirReader,
  type: Type,
  ids: readonly string[],
  parse: (record: Stored<ResourceOf<Type>>) => Parsed,
  shape: (record: Parsed) => Json,
): Promise<ReadonlyMap<string, Json>> =>
  readEach(ids, async (id) =>
    chainOf((await reader.history(type, id)).map((version) => shape(parse(version)))),
  );

const textIn = (record: JsonObject, name: string) => asJsonString(record[name]);

async function comparePatients({ source, reader, ids, people }: Move): Promise<Finding> {
  const patients = (await reader.all("Patient")).matches.map((patient) => fromPatient(patient));
  const chains = await readHistoryChains(
    reader,
    "Patient",
    patients.map(({ id }) => id),
    fromPatient,
    ({ version, change, name, phone, email, dateOfBirth }) => [
      version,
      change.command,
      change.at,
      { ...change.by },
      change.requestId,
      [name, phone, email, dateOfBirth],
    ],
  );
  const revisions = Map.groupBy(source.rows("patient_revisions"), (row) => row.patient_id);
  return compare(
    "patients",
    source.rows("patients").map((r) => ({
      former: r.id,
      id: ids.find("Patient", r.id),
      facts: {
        name: r.name,
        phone: r.phone,
        email: r.email,
        dateOfBirth: r.date_of_birth,
        archivedAt: r.archived_at,
        createdAt: r.created_at,
        version: r.version,
        chain: chainOf(
          (revisions.get(r.id) ?? []).map(({ version, command, occurred_at: at, ...c }) => [
            version,
            command,
            at,
            { ...people.author(c.actor_id, c.actor_email) },
            ids.find("Task", c.request_id),
            ["name", "phone", "email", "date_of_birth"].map((name) => textIn(c.after_record, name)),
          ]),
        ),
      },
    })),
    byId(patients, (p) => ({
      name: p.name,
      phone: p.phone,
      email: p.email,
      dateOfBirth: p.dateOfBirth,
      archivedAt: p.archivedAt,
      createdAt: p.createdAt,
      version: p.version,
      chain: chains.get(p.id) ?? null,
    })),
  );
}

interface Taken {
  readonly id: string;
  readonly from: number;
  readonly until: number;
}

function clashesIn(byOwner: ReadonlyMap<string, readonly Taken[]>): readonly string[] {
  return [...byOwner.values()].flatMap((taken) => {
    let latestUntil = -Infinity;
    const clashes: string[] = [];
    for (const { id, from, until } of taken.toSorted((a, b) => a.from - b.from)) {
      if (latestUntil > from) clashes.push(id);
      if (until > latestUntil) latestUntil = until;
    }
    return clashes;
  });
}

async function compareVisits({ source, reader, ids, people }: Move): Promise<readonly Finding[]> {
  const [{ matches }, { matches: slots }] = await Promise.all([
    reader.all("Appointment"),
    reader.all("Slot"),
  ]);
  const visits = matches.map((visit) => fromAppointment(visit));
  const chains = await readHistoryChains(
    reader,
    "Appointment",
    visits.map(({ id }) => id),
    fromAppointment,
    ({ version, change, startsAt, status }) => [
      version,
      change.id,
      change.command,
      change.at,
      { ...change.by },
      change.undoes,
      change.requestVersion,
      startsAt,
      status,
    ],
  );
  const spans = new Map(slots.map((slot) => [slot.id, spanOf(slot)]));
  const held = new Map(
    visits.map(({ id, slotIds }) => {
      const own = slotIds.flatMap((slotId) => spans.get(slotId) ?? []);
      return [
        id,
        {
          isWhole: own.length === slotIds.length,
          from: Math.min(...own.map(({ from }) => from)),
          until: Math.max(...own.map(({ until }) => until)),
        },
      ];
    }),
  );
  const heldBy = (id: string) => {
    const span = held.get(id);
    if (span?.isWhole !== true) return "incomplete";
    return Number.isFinite(span.from) ? [isoAt(span.from), isoAt(span.until)] : null;
  };
  const changes = Map.groupBy(
    source.rows("scheduling_changes").filter(({ entity }) => entity === "appointment"),
    (row) => row.entity_id,
  );
  const live = visits.filter(({ status }) => status !== "cancelled");

  return [
    compare(
      "visits",
      source.rows("appointments").map((r) => ({
        former: r.id,
        id: ids.find("Appointment", r.id),
        facts: {
          patientId: ids.find("Patient", r.patient_id),
          providerId: ids.find("Practitioner", r.provider_id),
          officeId: ids.find("Location", r.location_id),
          typeId: r.appointment_type_id,
          requestId: ids.find("Task", r.source_request_id),
          requestManaged: r.request_workflow_managed,
          status: r.status,
          startsAt: r.starts_at,
          endsAt: r.ends_at,
          timing: [r.duration_minutes, r.buffer_before_minutes, r.buffer_after_minutes],
          reason: r.reason,
          createdAt: r.created_at,
          version: r.version,
          held: r.status === "cancelled" ? null : [r.reserved_from, r.reserved_until],
          chain: chainOf(
            (changes.get(r.id) ?? []).map((c) => [
              c.version,
              c.id,
              c.command,
              c.occurred_at,
              { ...people.author(c.actor_id, c.actor_email) },
              c.compensates_change_id,
              c.request_after_version,
              new Date(textIn(c.after_record, "starts_at") ?? "").toISOString(),
              textIn(c.after_record, "status"),
            ]),
          ),
        },
      })),
      byId(visits, (v) => ({
        patientId: v.patientId,
        providerId: v.providerId,
        officeId: v.officeId,
        typeId: v.typeId,
        requestId: v.requestId,
        requestManaged: v.requestManaged,
        status: v.status,
        startsAt: v.startsAt,
        endsAt: v.endsAt,
        timing: [v.durationMinutes, v.bufferBeforeMinutes, v.bufferAfterMinutes],
        reason: v.reason,
        createdAt: v.createdAt,
        version: v.version,
        held: heldBy(v.id),
        chain: chains.get(v.id) ?? null,
      })),
    ),
    none(
      "visits that share a provider's time",
      clashesIn(
        Map.groupBy(
          live.map(({ id, providerId }) => ({
            id,
            providerId,
            from: held.get(id)?.from ?? 0,
            until: held.get(id)?.until ?? 0,
          })),
          ({ providerId }) => providerId,
        ),
      ),
    ),
    none(
      "visits that share a patient's time",
      clashesIn(
        Map.groupBy(
          live.map(({ id, patientId, startsAt, endsAt }) => ({
            id,
            patientId,
            from: Date.parse(startsAt),
            until: Date.parse(endsAt),
          })),
          ({ patientId }) => patientId,
        ),
      ),
    ),
  ];
}

const contentFacts = (c: ClinicalContent): Json =>
  c.kind === "note"
    ? [c.title, c.serviceDate, c.noteText]
    : [c.title, c.serviceDate, c.documentSource, c.documentReference, c.documentSha256];
const formerContent = (record: JsonObject): Json =>
  (record.record_kind === "note"
    ? ["title", "service_date", "note_text"]
    : ["title", "service_date", "document_source", "document_reference", "document_sha256"]
  ).map((name) => textIn(record, name));

async function compareClinical({ source, reader, ids, people }: Move): Promise<readonly Finding[]> {
  const [{ matches }, grants] = await Promise.all([
    reader.all("DocumentReference"),
    readSignerGrants(reader),
  ]);
  const records = matches.map((document) => fromDocument(document));
  const chains = await readHistoryChains(
    reader,
    "DocumentReference",
    records.map(({ id }) => id),
    fromDocument,
    ({ version, change, content, status }) => [
      version,
      change.command,
      change.at,
      { ...change.by },
      status,
      contentFacts(content),
    ],
  );
  const revisions = Map.groupBy(source.rows("patient_clinical_revisions"), (row) => row.record_id);
  return [
    compare(
      "clinical records",
      source.rows("patient_clinical_records").map((r) => ({
        former: r.id,
        id: ids.find("DocumentReference", r.id),
        facts: {
          patientId: ids.find("Patient", r.patient_id),
          appointmentId: ids.find("Appointment", r.appointment_id),
          status: r.status,
          version: r.version,
          amends:
            r.amends_id === null
              ? null
              : [ids.find("DocumentReference", r.amends_id), r.amends_version],
          author: { ...people.author(r.author_id, r.author_email) },
          signature:
            r.signed_at === null
              ? null
              : [r.signed_at, { ...people.author(r.signed_by, r.signed_by_email) }],
          errorReason: r.error_reason,
          createdAt: r.created_at,
          chain: chainOf(
            (revisions.get(r.id) ?? []).map((rev) => [
              rev.version,
              rev.command,
              rev.occurred_at,
              { ...people.author(rev.actor_id, rev.actor_email) },
              textIn(rev.after_record, "status"),
              formerContent(rev.after_record),
            ]),
          ),
        },
      })),
      byId(records, (r) => ({
        patientId: r.patientId,
        appointmentId: r.appointmentId,
        status: r.status,
        version: r.version,
        amends: r.amends === null ? null : [r.amends.id, r.amends.version],
        author: { ...r.author },
        signature: r.signature === null ? null : [r.signature.at, { ...r.signature.by }],
        errorReason: r.errorReason,
        createdAt: r.createdAt,
        chain: chains.get(r.id) ?? null,
      })),
    ),
    compare(
      "clinical signers",
      source.rows("clinical_signers").flatMap((r) => {
        const id = people.idOf(r.user_id);
        return id === null
          ? []
          : [
              {
                former: r.user_id,
                id,
                facts: {
                  enabled: r.enabled,
                  version: r.version,
                  at: r.configured_at,
                  by: { ...people.author(r.configured_by, null) },
                },
              },
            ];
      }),
      new Map(
        grants.map(({ userId, enabled, version, configuredAt: at, configuredBy }) => [
          userId,
          { enabled, version, at, by: { ...configuredBy } },
        ]),
      ),
    ),
  ];
}

async function wholeLedger(reader: FhirReader, patientId: string) {
  try {
    return await readLedger(reader, patientId);
  } catch (error) {
    if (error instanceof MedplumFailure && error.kind === "integrity") return null;
    throw error;
  }
}

async function compareLedgers({ source, reader, ids, people }: Move): Promise<readonly Finding[]> {
  const { matches } = await reader.all("Account");
  const owners = matches.flatMap(
    ({ subject }) => subject?.at(0)?.reference?.split("/").at(1) ?? [],
  );
  const ledgers = await readEach(owners, async (patientId) => wholeLedger(reader, patientId));
  return [
    compare(
      "ledger balances",
      source
        .rows("patient_billing_accounts")
        .filter(({ version }) => version > 0)
        .map((r) => ({
          former: r.patient_id,
          id: ids.find("Patient", r.patient_id),
          facts: { balanceCents: r.balance_cents, version: r.version },
        })),
      new Map(
        [...ledgers].map(([id, ledger]) => [
          id,
          { balanceCents: ledger?.balanceCents ?? null, version: ledger?.version ?? null },
        ]),
      ),
    ),
    compare(
      "ledger entries",
      source.rows("patient_billing_entries").map((r) => ({
        former: r.id,
        id: ids.find(r.kind === "charge" ? "ChargeItem" : "Basic", r.id),
        facts: {
          patientId: ids.find("Patient", r.patient_id),
          appointmentId: ids.find("Appointment", r.appointment_id),
          kind: r.kind,
          amounts: [r.amount_cents, r.resulting_balance_cents],
          version: r.version,
          description: r.description,
          serviceDate: r.service_date,
          method: r.payment_method,
          externalReference: r.external_reference,
          source: ids.find("ChargeItem", r.source_entry_id) ?? ids.find("Basic", r.source_entry_id),
          at: r.occurred_at,
          by: { ...people.author(r.actor_id, r.actor_email) },
        },
      })),
      byId(
        [...ledgers.values()].flatMap((ledger) => ledger?.entries ?? []),
        (e) => ({
          patientId: e.patientId,
          appointmentId: e.appointmentId,
          kind: e.kind,
          amounts: [e.amountCents, e.balanceCents],
          version: e.version,
          description: e.description,
          serviceDate: e.serviceDate,
          method: e.method,
          externalReference: e.externalReference,
          source: e.sourceEntryId,
          at: e.at,
          by: { ...e.by },
        }),
      ),
    ),
  ];
}

export async function comparePatientRecords(move: Move): Promise<readonly Finding[]> {
  return [
    await comparePatients(move),
    ...(await compareVisits(move)),
    ...(await compareClinical(move)),
    ...(await compareLedgers(move)),
  ];
}
