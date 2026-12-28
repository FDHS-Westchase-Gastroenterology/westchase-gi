import "server-only";

import { asJsonObject, asJsonString, jsonSchema } from "@/platform/json";
import type { JsonObject } from "@/platform/json";
import { MedplumFailure } from "@/platform/medplum/failure";
import { stringIn } from "@/platform/medplum/fhir";
import type { AuditEvent, Stored } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import { authorIn } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

/* One audit event as the log and the Technical record read it: who did what to which records, and
   the facts the command left for whoever reads about it. */

export interface BusinessEvent {
  readonly id: string;
  readonly occurredAt: string;
  /** The action's stable name, such as `appointment.book`. */
  readonly action: string;
  /** The action it took back, when it was an Undo. */
  readonly undid: string | null;
  /** A person on the staff, or the name of the service that did it on its own. */
  readonly actor: Author | { readonly service: string };
  /** The records it was about, the main one first. */
  readonly about: readonly string[];
  readonly patientId: string | null;
  readonly details: JsonObject;
  /** The mark every record of the same command carries. */
  readonly changeId: string | null;
}

function detailsOf(event: AuditEvent): JsonObject {
  const text = stringIn(event, "details");
  if (text === null) return {};
  try {
    return asJsonObject(jsonSchema.parse(JSON.parse(text))) ?? {};
  } catch {
    throw new MedplumFailure("integrity");
  }
}

const actorOf = ({ agent }: AuditEvent): BusinessEvent["actor"] => {
  const who = agent.find(({ requestor }) => requestor)?.who;
  return authorIn(who) ?? { service: who?.identifier?.value ?? "" };
};

export function fromAuditEvent(event: Stored<AuditEvent>): BusinessEvent {
  const codes = (event.subtype ?? []).flatMap(({ system, code }) =>
    system === SYSTEM.action && code !== undefined ? [code] : [],
  );
  const action = codes.at(0);
  if (action === undefined) throw new MedplumFailure("integrity");
  const named = (role: string | undefined) =>
    (event.entity ?? []).flatMap((entity) =>
      entity.role?.code === role && entity.what?.reference !== undefined
        ? [entity.what.reference]
        : [],
    );
  return {
    id: event.id,
    occurredAt: new Date(event.recorded).toISOString(),
    action,
    undid: codes.at(1) ?? null,
    actor: actorOf(event),
    about: named(undefined),
    patientId: named("patient").at(0)?.split("/").at(1) ?? null,
    details: detailsOf(event),
    changeId: stringIn(event, "change"),
  };
}

/** The first record of a type that an event is about. */
export const idAmong = ({ about }: BusinessEvent, resourceType: string): string | null =>
  about
    .find((reference) => reference.startsWith(`${resourceType}/`))
    ?.split("/")
    .at(1) ?? null;

const RECORD_WORDS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    Account: "billing account",
    Appointment: "appointment",
    AuditEvent: "outside change",
    ChargeItem: "charge",
    DocumentReference: "clinical record",
    HealthcareService: "appointment type",
    Location: "office",
    Organization: "practice",
    Patient: "patient",
    Practitioner: "staff",
    Task: "request",
  }),
);

/** What an event was about, in the words and with the id the Technical record shows. */
export function subjectOf(event: BusinessEvent): {
  readonly entity: string;
  readonly id: string | null;
} {
  const about = event.about.at(0)?.split("/") ?? [];
  const { details } = event;
  const recipient = asJsonString(details.recipient_id);
  if (recipient !== null) return { entity: "recipient", id: recipient };
  return {
    entity: asJsonString(details.entity) ?? RECORD_WORDS.get(about.at(0) ?? "") ?? "portal",
    id: asJsonString(details.type_id) ?? about.at(1) ?? null,
  };
}
