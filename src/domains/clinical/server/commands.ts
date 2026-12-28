import "server-only";

import type { z } from "zod";

import {
  clinicalCommandInputSchema,
  clinicalCommandOutcomeSchema,
} from "@/domains/clinical/contract";
import type { ClinicalCommandInput, ClinicalCommandOutcome } from "@/domains/clinical/contract";
import { answerCommand } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import { codeable, extInteger, idFrom, refTo } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";
import type { Transaction } from "@/platform/medplum/transaction";
import type { Actor } from "@/platform/session/auth";
import { readMember } from "@/platform/session/member";
import type { Author, Member } from "@/platform/session/member";

import { fromDocument, toDocument } from "./clinical-record";
import type { ClinicalRecord, StoredClinicalRecord } from "./clinical-record";
import { maySign, readSignerGrant, toSignerGrant } from "./signers";

type Command = z.output<typeof clinicalCommandInputSchema>["command"];
type CommandOf<Kind extends Command["kind"]> = Extract<Command, { kind: Kind }>;
type RecordChange = CommandOf<"amend" | "enter_in_error" | "sign" | "update_draft">;
type Failure = Extract<ClinicalCommandOutcome, { ok: false }>;
type Decided = Decision<ClinicalCommandOutcome>;
/** The state of a command whose member is known to be there. */
type State = CommandState & { readonly member: Member };

const CLINICAL_SIGNING = { label: "clinical-command" } as const;

/** What a clinical command promises to be. */
export const clinicalIntent = (actor: Pick<Actor, "id">, command: Command): CommandIntent => ({
  signing: CLINICAL_SIGNING,
  fields: () => ({ actorId: actor.id, command }),
});

const refuse = (code: Failure["code"], currentVersion?: number) => ({
  refuse: {
    ok: false as const,
    code,
    ...(currentVersion === undefined ? {} : { currentVersion: String(currentVersion) }),
  },
});

export async function readRecord(
  reader: FhirReader,
  recordId: string,
): Promise<StoredClinicalRecord | null> {
  const document = await reader.read("DocumentReference", recordId);
  return document === null ? null : fromDocument(document);
}

const wroteIt = (record: ClinicalRecord, { id }: Member) =>
  "id" in record.author && record.author.id === id;

/** Whether someone may take a record out of use: an administrator, or the author, who must also
 * still be allowed to sign when they signed it. */
const mayWithdraw = (record: ClinicalRecord, member: Member, signer: boolean) =>
  member.role === "admin" || (wroteIt(record, member) && (record.signature === null || signer));

/* Who may sign. */

async function setSigner(
  { reader, tx, now, member }: State,
  command: CommandOf<"set_signer">,
): Promise<Decided> {
  if (member.role !== "admin") return refuse("forbidden");
  const { userId, enabled } = command;
  const [person, grant] = await Promise.all([
    readMember(reader, userId),
    readSignerGrant(reader, userId),
  ]);
  if (person === null || (enabled && !(person.active && person.onboardedAt !== null))) {
    return refuse("staff_unavailable");
  }
  const current = grant?.version ?? 0;
  if (String(current) !== command.expectedVersion) return refuse("stale_version", current);

  const version = current + 1;
  const next = toSignerGrant({
    userId,
    enabled,
    version,
    configuredBy: { id: member.id },
    configuredAt: now.toISOString(),
  });
  const about =
    grant === null ? tx.create({ ...next, id: undefined }) : tx.update(grant.resource, next);
  return {
    answer: { ok: true, entity: "signer", id: userId, version: String(version) },
    audit: {
      action: "clinical.signer_permission_changed",
      effect: grant === null ? "C" : "U",
      about: [about, `Practitioner/${userId}`],
      details: { enabled, version },
    },
  };
}

/* The records. */

/**
 * The statement beside a record that says who signed, amended or withdrew it. Nothing the portal
 * can do changes one, so it stands even if the record itself were ever rewritten.
 */
function attest(
  tx: Transaction,
  { target, record, source }: { target: string; record: ClinicalRecord; source: string | null },
): void {
  const { command, by, at } = record.change;
  tx.create({
    resourceType: "Provenance",
    target: [{ reference: target }],
    recorded: at,
    activity: codeable(SYSTEM.action, `clinical.${command}`),
    agent: [{ who: "id" in by ? refTo("Practitioner", by.id) : { display: by.email } }],
    ...(source === null ? {} : { entity: [{ role: "source", what: { reference: source } }] }),
    extension: [...extInteger("record-version", record.version)],
  });
}

/** Writes a record and answers with it. */
function save(
  tx: Transaction,
  next: ClinicalRecord,
  current: StoredClinicalRecord | null,
): Decided {
  const { version, status, amends, patientId, change } = next;
  const target =
    current === null
      ? tx.create({ ...toDocument(next), id: undefined })
      : tx.update(current.resource, toDocument(next, current.resource));
  if (change.command !== "create" && change.command !== "update_draft") {
    const source = amends === null ? null : `DocumentReference/${amends.id}`;
    attest(tx, { target, record: next, source });
  }
  return {
    answer: {
      ok: true,
      entity: "record",
      id: current?.id ?? target,
      patientId,
      version: String(version),
    },
    audit: {
      action: `clinical.${change.command}`,
      effect: current === null ? "C" : "U",
      about: [target],
      details: { version, status, amends_id: amends?.id ?? null },
      patientId,
    },
  };
}

async function create(
  { reader, tx, now, member }: State,
  { patientId, appointmentId, content }: CommandOf<"create">,
): Promise<Decided> {
  const [patient, visit] = await Promise.all([
    reader.read("Patient", patientId),
    appointmentId === null ? null : reader.read("Appointment", appointmentId),
  ]);
  if (patient === null) return refuse("patient_not_found");
  if (
    appointmentId !== null &&
    visit?.participant.some(({ actor }) => idFrom(actor, "Patient") === patientId) !== true
  ) {
    return refuse("appointment_patient_mismatch");
  }
  const at = now.toISOString();
  const by: Author = { id: member.id };
  return save(
    tx,
    {
      patientId,
      appointmentId,
      content,
      status: "draft",
      amends: null,
      version: 1,
      author: by,
      signature: null,
      errorReason: null,
      createdAt: at,
      change: { command: "create", by, at },
    },
    null,
  );
}

/** Whether a signed record already has an amendment that still counts. */
async function isAmended(reader: FhirReader, recordId: string): Promise<boolean> {
  const { matches } = await reader.all("DocumentReference", {
    relatesto: `DocumentReference/${recordId}`,
  });
  return matches.some((document) => fromDocument(document).status !== "entered_in_error");
}

async function amend(
  { reader, tx, now, member }: State,
  current: StoredClinicalRecord,
  { content }: CommandOf<"amend">,
): Promise<Decided> {
  if (current.status !== "signed") return refuse("record_not_signed");
  if (await isAmended(reader, current.id)) return refuse("amendment_exists");
  if (content.kind !== current.content.kind) return refuse("invalid_command");
  const at = now.toISOString();
  const by: Author = { id: member.id };
  return save(
    tx,
    {
      patientId: current.patientId,
      appointmentId: current.appointmentId,
      content,
      status: "draft",
      amends: { id: current.id, version: current.version },
      version: 1,
      author: by,
      signature: null,
      errorReason: null,
      createdAt: at,
      change: { command: "amend", by, at },
    },
    null,
  );
}

/** Why its author cannot sign a draft, or null when they can. */
async function signRefusal(
  { reader, member }: State,
  { content, amends }: StoredClinicalRecord,
): Promise<ReturnType<typeof refuse> | null> {
  const [signer, parent] = await Promise.all([
    maySign(reader, member.id),
    amends === null ? null : readRecord(reader, amends.id),
  ]);
  if (!signer) return refuse("signing_not_enabled");
  if (content.kind === "note" && content.noteText.trim() === "") return refuse("empty_note");
  const moved =
    amends !== null && (parent?.status !== "signed" || parent.version !== amends.version);
  return moved ? refuse("amendment_source_changed") : null;
}

/** What a command makes of a record that is still the version its sender saw. */
async function changed(
  state: State,
  current: StoredClinicalRecord,
  command: Exclude<RecordChange, { kind: "amend" }>,
): Promise<Partial<ClinicalRecord> | ReturnType<typeof refuse>> {
  const { member, now, reader } = state;
  if (command.kind === "enter_in_error") {
    if (current.status === "entered_in_error") return refuse("already_entered_in_error");
    if (!mayWithdraw(current, member, await maySign(reader, member.id))) {
      return refuse("forbidden");
    }
    return { status: "entered_in_error", errorReason: command.reason };
  }
  if (!wroteIt(current, member)) return refuse("not_record_author");
  if (current.status !== "draft") return refuse("record_not_draft");
  if (command.kind === "update_draft") {
    const { content } = command;
    return content.kind === current.content.kind ? { content } : refuse("invalid_command");
  }
  const refusal = await signRefusal(state, current);
  if (refusal !== null) return refusal;
  return { status: "signed", signature: { by: { id: member.id }, at: now.toISOString() } };
}

async function changeRecord(state: State, command: RecordChange): Promise<Decided> {
  const { reader, tx, now, member } = state;
  const current = await readRecord(reader, command.recordId);
  if (current === null) return refuse("not_found");
  if (String(current.version) !== command.expectedVersion) {
    return refuse("stale_version", current.version);
  }
  if (command.kind === "amend") return amend(state, current, command);
  const next = await changed(state, current, command);
  if ("refuse" in next) return next;
  const change = { command: command.kind, by: { id: member.id }, at: now.toISOString() };
  return save(tx, { ...current, ...next, version: current.version + 1, change }, current);
}

async function decide(state: CommandState, command: Command): Promise<Decided> {
  const { member } = state;
  if (member === null) return refuse("unauthorized");
  if (command.kind === "set_signer") return setSigner({ ...state, member }, command);
  if (command.kind === "create") return create({ ...state, member }, command);
  return changeRecord({ ...state, member }, command);
}

/** Why the answer to an earlier command is no longer this person's to hear. */
async function recheck(
  { reader, member }: Pick<CommandState, "member" | "reader">,
  command: Command,
): Promise<Failure | null> {
  if (member === null) return refuse("unauthorized").refuse;
  if (command.kind === "set_signer") {
    return member.role === "admin" ? null : refuse("forbidden").refuse;
  }
  if (command.kind === "sign") {
    return (await maySign(reader, member.id)) ? null : refuse("signing_not_enabled").refuse;
  }
  if (command.kind !== "enter_in_error" || member.role === "admin") return null;
  const [record, signer] = await Promise.all([
    readRecord(reader, command.recordId),
    maySign(reader, member.id),
  ]);
  return record !== null && mayWithdraw(record, member, signer) ? null : refuse("forbidden").refuse;
}

/**
 * Carries out one clinical command. A draft is its author's alone, a signed record changes only
 * through an amendment, and a record entered in error stays, with the reason it was.
 */
export async function executeClinicalCommand(
  actor: Pick<Actor, "id">,
  input: ClinicalCommandInput,
): Promise<ClinicalCommandOutcome> {
  const parsed = clinicalCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  return answerCommand(
    {
      identity: "clinical",
      family: "clinical",
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: clinicalIntent(actor, command),
      reply: clinicalCommandOutcomeSchema,
      allow: (member) => member !== null && member.onboardedAt !== null,
      refusals: {
        forbidden: { ok: false, code: "unauthorized" },
        conflict: { ok: false, code: "idempotency_conflict" },
      },
      recheck: async (state) => recheck(state, command),
      decide: async (state) => decide(state, command),
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}
