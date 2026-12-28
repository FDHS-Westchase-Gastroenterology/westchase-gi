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
import type { FhirReader } from "@/platform/medplum/search";
import { isoAt } from "@/platform/time/practice-clock";

import { byId, compare, inOneOrder, none } from "../compare";
import type { Finding } from "../compare";
import { inSteps } from "../engine";
import type { Move } from "../engine";

/* Patients and what hangs on them: their visits, clinical records and ledgers. */

/** What has to be read once for every record, by id. */
async function readEach<Item>(
  ids: readonly string[],
  read: (id: string) => Promise<Item>,
): Promise<ReadonlyMap<string, Item>> {
  const found = new Map<string, Item>();
  for (const some of inSteps(ids, 20)) {
    // A few at a time, so that a long list does not arrive at the server all at once.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const items = await Promise.all(some.map(async (id) => [id, await read(id)] as const));
    for (const [id, item] of items) found.set(id, item);
  }
  return found;
}

/** The versions of a record, each once. A visit that was taken off its request has two records of
 * the same version. */
const chainOf = (versions: readonly Json[]): Json => {
  const chain = inOneOrder(versions);
  return Array.isArray(chain) ? [...new Set<Json>(chain)] : chain;
};

/** What every version of these records says, by id. */
const readChains = async (
  ids: readonly string[],
  read: (id: string) => Promise<readonly Json[]>,
): Promise<ReadonlyMap<string, Json>> => readEach(ids, async (id) => chainOf(await read(id)));

const textIn = (record: JsonObject, name: string) => asJsonString(record[name]);

async function comparePatients({ source, reader, ids, people }: Move): Promise<Finding> {
  const { matches } = await reader.all("Patient");
  const patients = matches.map((patient) => fromPatient(patient));
  const chains = await readChains(
    patients.map(({ id }) => id),
    async (id) =>
      (await reader.history("Patient", id))
        .map((version) => fromPatient(version))
        .map(({ version, change, name, phone, email, dateOfBirth }) => ({
          version,
          command: change.command,
          at: change.at,
          by: { ...change.by },
          requestId: change.requestId,
          fields: [name, phone, email, dateOfBirth],
        })),
  );
  const revisions = Map.groupBy(source.rows("patient_revisions"), (row) => row.patient_id);
  return compare(
    "patients",
    source.rows("patients").map((row) => ({
      former: row.id,
      id: ids.find("Patient", row.id),
      facts: {
        name: row.name,
        phone: row.phone,
        email: row.email,
        dateOfBirth: row.date_of_birth,
        archivedAt: row.archived_at,
        createdAt: row.created_at,
        version: row.version,
        chain: chainOf(
          (revisions.get(row.id) ?? []).map(({ version, command, occurred_at: at, ...change }) => ({
            version,
            command,
            at,
            by: { ...people.author(change.actor_id, change.actor_email) },
            requestId: ids.find("Task", change.request_id),
            fields: ["name", "phone", "email", "date_of_birth"].map((name) =>
              textIn(change.after_record, name),
            ),
          })),
        ),
      },
    })),
    byId(patients, (patient) => ({
      name: patient.name,
      phone: patient.phone,
      email: patient.email,
      dateOfBirth: patient.dateOfBirth,
      archivedAt: patient.archivedAt,
      createdAt: patient.createdAt,
      version: patient.version,
      chain: chains.get(patient.id) ?? null,
    })),
  );
}

interface Taken {
  readonly id: string;
  readonly from: number;
  readonly until: number;
}

/** Visits that take time somebody or something else already has, by whose time it is. */
function clashesIn(byOwner: ReadonlyMap<string, readonly Taken[]>): readonly string[] {
  return [...byOwner.values()].flatMap((taken) => {
    const inOrder = taken.toSorted((a, b) => a.from - b.from);
    return inOrder.flatMap(({ id, from }, index) => {
      const before = inOrder.slice(0, index);
      return before.some(({ until }) => until > from) ? [id] : [];
    });
  });
}

async function compareVisits({ source, reader, ids, people }: Move): Promise<readonly Finding[]> {
  const [{ matches }, { matches: slots }] = await Promise.all([
    reader.all("Appointment"),
    reader.all("Slot"),
  ]);
  const visits = matches.map((visit) => fromAppointment(visit));
  const chains = await readChains(
    visits.map(({ id }) => id),
    async (id) =>
      (await reader.history("Appointment", id))
        .map((version) => fromAppointment(version))
        .map(({ version, change, startsAt, status }) => ({
          version,
          change: change.id,
          command: change.command,
          at: change.at,
          by: { ...change.by },
          undoes: change.undoes,
          requestVersion: change.requestVersion,
          startsAt,
          status,
        })),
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
      source.rows("appointments").map((row) => ({
        former: row.id,
        id: ids.find("Appointment", row.id),
        facts: {
          patientId: ids.find("Patient", row.patient_id),
          providerId: ids.find("Practitioner", row.provider_id),
          officeId: ids.find("Location", row.location_id),
          typeId: row.appointment_type_id,
          requestId: ids.find("Task", row.source_request_id),
          requestManaged: row.request_workflow_managed,
          status: row.status,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          timing: [row.duration_minutes, row.buffer_before_minutes, row.buffer_after_minutes],
          reason: row.reason,
          createdAt: row.created_at,
          version: row.version,
          held: row.status === "cancelled" ? null : [row.reserved_from, row.reserved_until],
          chain: chainOf(
            (changes.get(row.id) ?? []).map((change) => ({
              version: change.version,
              change: change.id,
              command: change.command,
              at: change.occurred_at,
              by: { ...people.author(change.actor_id, change.actor_email) },
              undoes: change.compensates_change_id,
              requestVersion: change.request_after_version,
              startsAt: new Date(textIn(change.after_record, "starts_at") ?? "").toISOString(),
              status: textIn(change.after_record, "status"),
            })),
          ),
        },
      })),
      byId(visits, (visit) => ({
        patientId: visit.patientId,
        providerId: visit.providerId,
        officeId: visit.officeId,
        typeId: visit.typeId,
        requestId: visit.requestId,
        requestManaged: visit.requestManaged,
        status: visit.status,
        startsAt: visit.startsAt,
        endsAt: visit.endsAt,
        timing: [visit.durationMinutes, visit.bufferBeforeMinutes, visit.bufferAfterMinutes],
        reason: visit.reason,
        createdAt: visit.createdAt,
        version: visit.version,
        held: heldBy(visit.id),
        chain: chains.get(visit.id) ?? null,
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

const contentFacts = (content: ClinicalContent): Json =>
  content.kind === "note"
    ? [content.title, content.serviceDate, content.noteText]
    : [
        content.title,
        content.serviceDate,
        content.documentSource,
        content.documentReference,
        content.documentSha256,
      ];
const formerContent = (record: JsonObject): Json =>
  record.record_kind === "note"
    ? [textIn(record, "title"), textIn(record, "service_date"), textIn(record, "note_text")]
    : [
        textIn(record, "title"),
        textIn(record, "service_date"),
        textIn(record, "document_source"),
        textIn(record, "document_reference"),
        textIn(record, "document_sha256"),
      ];

async function compareClinical({ source, reader, ids, people }: Move): Promise<readonly Finding[]> {
  const [{ matches }, grants] = await Promise.all([
    reader.all("DocumentReference"),
    readSignerGrants(reader),
  ]);
  const records = matches.map((document) => fromDocument(document));
  const chains = await readChains(
    records.map(({ id }) => id),
    async (id) =>
      (await reader.history("DocumentReference", id))
        .map((version) => fromDocument(version))
        .map(({ version, change, content, status }) => ({
          version,
          command: change.command,
          at: change.at,
          by: { ...change.by },
          status,
          content: contentFacts(content),
        })),
  );
  const revisions = Map.groupBy(source.rows("patient_clinical_revisions"), (row) => row.record_id);
  return [
    compare(
      "clinical records",
      source.rows("patient_clinical_records").map((row) => ({
        former: row.id,
        id: ids.find("DocumentReference", row.id),
        facts: {
          patientId: ids.find("Patient", row.patient_id),
          appointmentId: ids.find("Appointment", row.appointment_id),
          status: row.status,
          version: row.version,
          amends:
            row.amends_id === null
              ? null
              : [ids.find("DocumentReference", row.amends_id), row.amends_version],
          author: { ...people.author(row.author_id, row.author_email) },
          signature:
            row.signed_at === null
              ? null
              : { at: row.signed_at, by: { ...people.author(row.signed_by, row.signed_by_email) } },
          errorReason: row.error_reason,
          createdAt: row.created_at,
          chain: chainOf(
            (revisions.get(row.id) ?? []).map((revision) => ({
              version: revision.version,
              command: revision.command,
              at: revision.occurred_at,
              by: { ...people.author(revision.actor_id, revision.actor_email) },
              status: textIn(revision.after_record, "status"),
              content: formerContent(revision.after_record),
            })),
          ),
        },
      })),
      byId(records, (record) => ({
        patientId: record.patientId,
        appointmentId: record.appointmentId,
        status: record.status,
        version: record.version,
        amends: record.amends === null ? null : [record.amends.id, record.amends.version],
        author: { ...record.author },
        signature:
          record.signature === null
            ? null
            : { at: record.signature.at, by: { ...record.signature.by } },
        errorReason: record.errorReason,
        createdAt: record.createdAt,
        chain: chains.get(record.id) ?? null,
      })),
    ),
    compare(
      "clinical signers",
      source.rows("clinical_signers").flatMap((row) => {
        const id = people.idOf(row.user_id);
        const facts = {
          enabled: row.enabled,
          version: row.version,
          at: row.configured_at,
          by: { ...people.author(row.configured_by, null) },
        };
        return id === null ? [] : [{ former: row.user_id, id, facts }];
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

/** A patient's ledger. Adding it up again is part of reading it, and one that doesn't add up has
 * nothing to say. */
async function wholeLedger(reader: FhirReader, patientId: string) {
  try {
    return await readLedger(reader, patientId);
  } catch (error) {
    if (error instanceof MedplumFailure && error.kind === "integrity") return null;
    throw error;
  }
}

async function compareLedgers({ source, reader, ids, people }: Move): Promise<readonly Finding[]> {
  const accounts = source.rows("patient_billing_accounts");
  const { matches } = await reader.all("Account");
  const owners = matches.flatMap(
    ({ subject }) => subject?.at(0)?.reference?.split("/").at(1) ?? [],
  );
  const ledgers = await readEach(owners, async (patientId) => wholeLedger(reader, patientId));
  return [
    compare(
      "ledger balances",
      // An account nothing was ever entered in has nothing to keep.
      accounts
        .filter(({ version }) => version > 0)
        .map((row) => ({
          former: row.patient_id,
          id: ids.find("Patient", row.patient_id),
          facts: { balanceCents: row.balance_cents, version: row.version },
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
      source.rows("patient_billing_entries").map((row) => {
        const holder = row.kind === "charge" ? "ChargeItem" : "Basic";
        return {
          former: row.id,
          id: ids.find(holder, row.id),
          facts: {
            patientId: ids.find("Patient", row.patient_id),
            appointmentId: ids.find("Appointment", row.appointment_id),
            kind: row.kind,
            amounts: [row.amount_cents, row.resulting_balance_cents],
            version: row.version,
            description: row.description,
            serviceDate: row.service_date,
            method: row.payment_method,
            externalReference: row.external_reference,
            source:
              ids.find("ChargeItem", row.source_entry_id) ?? ids.find("Basic", row.source_entry_id),
            at: row.occurred_at,
            by: { ...people.author(row.actor_id, row.actor_email) },
          },
        };
      }),
      byId(
        [...ledgers.values()].flatMap((ledger) => ledger?.entries ?? []),
        (entry) => ({
          patientId: entry.patientId,
          appointmentId: entry.appointmentId,
          kind: entry.kind,
          amounts: [entry.amountCents, entry.balanceCents],
          version: entry.version,
          description: entry.description,
          serviceDate: entry.serviceDate,
          method: entry.method,
          externalReference: entry.externalReference,
          source: entry.sourceEntryId,
          at: entry.at,
          by: { ...entry.by },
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
