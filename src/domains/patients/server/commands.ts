import "server-only";

import type { z } from "zod";

import {
  patientCommandInputSchema,
  patientCommandOutcomeSchema,
} from "@/domains/patients/contract";
import type { PatientCommandInput, PatientCommandOutcome } from "@/domains/patients/contract";
import { readRequest, saveRequest } from "@/domains/requests/server/commands";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import { fromAppointment, withoutRequest } from "@/domains/scheduling/server/records/visit-record";
import { answerCommand } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";
import { practiceDate } from "@/platform/time/week-calendar";

import { fromPatient, toPatient } from "./patient-record";
import type { PatientRecord, StoredPatient } from "./patient-record";

type Input = z.output<typeof patientCommandInputSchema>;
type Command = Input["command"];
type Failure = Extract<PatientCommandOutcome, { ok: false }>;

const PATIENT_SIGNING = { label: "patient-command" } as const;

/** What a patient command promises to be. */
export const patientIntent = (actor: Pick<Actor, "id">, command: Command): CommandIntent => ({
  signing: PATIENT_SIGNING,
  fields: () => ({ actorId: actor.id, command }),
});

const refuse = (code: Failure["code"], currentVersion?: number) => ({
  refuse: {
    ok: false as const,
    code,
    ...(currentVersion === undefined ? {} : { currentVersion: String(currentVersion) }),
  },
});

/** The patient as they are now, or null when there is none with this id. */
export async function readPatientRecord(
  reader: FhirReader,
  patientId: string,
): Promise<StoredPatient | null> {
  const patient = await reader.read("Patient", patientId);
  return patient === null ? null : fromPatient(patient);
}

const isBornLater = (command: Command, now: Date) =>
  "patient" in command &&
  command.patient.dateOfBirth !== null &&
  command.patient.dateOfBirth > practiceDate(now);

/** Whether a request stands where a command that links or unlinks it needs it. */
function linkRefusal(command: Command, request: StoredRequest | null) {
  if (request === null) return refuse("request_not_found");
  const wanted = command.kind === "unlink_request" ? command.patientId : null;
  return request.patientId === wanted ? null : refuse("request_link_conflict");
}

/** A patient after a command, or the reason it cannot be carried out. */
function changed(
  current: StoredPatient,
  command: Exclude<Command, { kind: "create" }>,
  at: string,
): Omit<PatientRecord, "change"> | ReturnType<typeof refuse> {
  const { version, archivedAt } = current;
  if (String(version) !== command.expectedVersion) return refuse("stale_version", version);
  const editing = command.kind === "update" || command.kind === "link_request";
  if (archivedAt !== null && editing) return refuse("patient_archived");
  if (command.kind === "set_archived" && command.archived === (archivedAt !== null)) {
    return refuse("unchanged");
  }
  return {
    ...current,
    version: version + 1,
    ...(command.kind === "update" ? command.patient : {}),
    ...(command.kind === "set_archived" ? { archivedAt: command.archived ? at : null } : {}),
  };
}

/** Takes a request off the visits booked from it: they stay their patient's, and it does not. */
async function takeOffVisits(
  { reader, tx }: Pick<CommandState, "reader" | "tx">,
  requestId: string,
): Promise<void> {
  const { matches } = await reader.all("Appointment", { "supporting-info": `Task/${requestId}` });
  for (const appointment of matches) {
    tx.update(appointment, withoutRequest(fromAppointment(appointment)));
  }
}

/**
 * What must still hold of the request a registration is for. It is checked with the registration
 * and is no part of what the command promises, so a retry answers with its first result even when
 * the request has moved on since.
 */
interface ReviewedRequest {
  readonly version: string;
}

async function decide(
  { reader, tx, now, member }: CommandState,
  command: Command,
  reviewed: ReviewedRequest | null,
): Promise<Decision<PatientCommandOutcome>> {
  if (command.kind === "set_archived" && member?.role !== "admin") return refuse("forbidden");
  if (isBornLater(command, now)) return refuse("invalid_command");

  const requestId = "requestId" in command ? command.requestId : null;
  const request = requestId === null ? null : await readRequest(reader, requestId);
  const refusal = requestId === null ? null : linkRefusal(command, request);
  if (refusal !== null) return refusal;
  if (reviewed !== null && String(request?.version) !== reviewed.version) {
    return refuse("stale_version");
  }

  const at = now.toISOString();
  const by = { id: member?.id ?? "" };
  const change = { command: command.kind, requestId, by, at };
  let patientId: string;
  let version = 1;
  if (command.kind === "create") {
    const record = { ...command.patient, version, archivedAt: null, createdAt: at, change };
    patientId = tx.create({ ...toPatient(record), id: undefined });
  } else {
    const current = await readPatientRecord(reader, command.patientId);
    if (current === null) return refuse("not_found");
    const next = changed(current, command, at);
    if ("refuse" in next) return next;
    ({ version } = next);
    ({ patientId } = command);
    tx.update(current.resource, toPatient({ ...next, change }, current.resource));
  }

  if (request !== null && command.kind === "unlink_request") {
    await takeOffVisits({ reader, tx }, request.id);
    saveRequest(tx, request, { ...request, patientId: null, link: null, appointmentId: null });
  } else if (request !== null) {
    saveRequest(tx, request, { ...request, patientId, link: { at, by } });
  }
  const isNew = command.kind === "create";
  return {
    answer: { ok: true, patientId, version: String(version) },
    audit: {
      action: `patient.${command.kind}`,
      effect: isNew ? "C" : "U",
      about: [
        isNew ? patientId : `Patient/${patientId}`,
        ...(requestId === null ? [] : [`Task/${requestId}`]),
      ],
      details: {
        version,
        ...(command.kind === "set_archived" ? { archived: command.archived } : {}),
      },
      patientId,
    },
  };
}

/**
 * Carries out one command on the patient registry. A key sent twice answers with the first result,
 * and a version staff did not see is refused with nothing written.
 */
export async function executePatientCommand(
  actor: Actor,
  input: PatientCommandInput,
  reviewed: ReviewedRequest | null = null,
): Promise<PatientCommandOutcome> {
  const parsed = patientCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command } = parsed.data;
  return answerCommand(
    {
      identity: "patients",
      family: "patient",
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: patientIntent(actor, command),
      reply: patientCommandOutcomeSchema,
      allow: (member) => member !== null,
      refusals: {
        forbidden: { ok: false, code: "unauthorized" },
        conflict: { ok: false, code: "idempotency_conflict" },
      },
      decide: async (state) => decide(state, command, reviewed),
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}
