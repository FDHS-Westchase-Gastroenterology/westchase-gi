import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import type { RequestLocation } from "@/domains/practice/request-locations";
import { REQUEST_TIMES } from "@/domains/requests/contract/intake";
import type { RequestTime } from "@/domains/requests/contract/intake";
import {
  CLOSURE_REASONS,
  CONTACT_COMPLETION_REASON,
  CONTACT_OUTCOMES,
  REQUEST_STATES,
  WORKFLOW_COMMAND_KINDS,
} from "@/domains/requests/contract/workflow";
import type { ContactOutcome } from "@/domains/requests/contract/workflow";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  booleanIn,
  codeable,
  codeIn,
  codeOf,
  extBoolean,
  extCode,
  extensionOf,
  extensionsOf,
  extGroup,
  extInstant,
  extInteger,
  extReference,
  extString,
  idFrom,
  instantIn,
  integerIn,
  otherExtensions,
  referenceIn,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Extension, Stored, Task } from "@/platform/medplum/fhir";
import { extensionUrl, SYSTEM } from "@/platform/medplum/names";
import { authorIn, authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

import type { RequestDecision, RequestWork } from "./workflow-rules";

/* An appointment request as a `Task`. The Task is where a request stands: its state, its
   decisions and its notes. What the patient wrote stays whole in the `QuestionnaireResponse` it
   focuses on, and who they said they were in the `Person` it names, whether or not a patient
   record is linked later. */

export interface Decision extends RequestDecision {
  readonly by: Author;
}

export interface RequestNote {
  readonly id: string;
  readonly by: Author;
  readonly at: string;
  readonly text: string;
}

/** A call that was written down before calls moved a request on. No new one is ever added. */
export interface EarlierCall {
  readonly id: string;
  readonly outcome: ContactOutcome;
  readonly callAgainAt: string | null;
  readonly by: Author;
  readonly at: string;
}

export interface RequestRecord {
  /** Moves on with every decision. A note or a link leaves it alone, so neither makes a
   * colleague's open card out of date. */
  readonly version: number;
  readonly work: RequestWork;
  /** Oldest first. */
  readonly decisions: readonly Decision[];
  readonly notes: readonly RequestNote[];
  readonly earlierCalls: readonly EarlierCall[];
  readonly receivedAt: string;
  readonly origin: "staff" | "website";
  readonly locale: string;
  readonly location: RequestLocation;
  readonly preferredTime: RequestTime;
  /** The Person who asked, as they described themselves. */
  readonly requesterId: string;
  /** The QuestionnaireResponse that holds the answers as sent. */
  readonly answersId: string;
  /** The patient record staff linked it to. */
  readonly patientId: string | null;
  /** When they did, and who. */
  readonly link: { readonly at: string; readonly by: Author } | null;
  /** The calendar visit it was booked into. */
  readonly appointmentId: string | null;
  /** When it was last worked, and by whom. */
  readonly activity: { readonly at: string; readonly by: Author | null } | null;
  /** Kept past its retention period, for a legal or clinical reason. */
  readonly heldAt: string | null;
}

export interface StoredRequest extends RequestRecord {
  readonly id: string;
  readonly task: Stored<Task>;
}

const TASK_CODE = "appointment-request";
/** What is left of a request that was disposed of. No screen, search or command finds it. */
export const DISPOSED_REQUEST = "disposed-request";
/** Whether a task found by its id is a request at all. */
export const isRequest = ({ code }: Task) => codeIn(code, SYSTEM.task) === TASK_CODE;
/** Finds the appointment requests among the tasks. */
export const REQUEST_TASKS = { code: `${SYSTEM.task}|${TASK_CODE}` } as const;
/** Finds the ones in these states. */
export const inStates = (states: readonly RequestWork["state"][]) =>
  states.map((state) => `${SYSTEM.requestState}|${state}`).join(",");

const WORK_FIELDS = {
  callAgainAt: "call-again-at",
  bookingConfirmedAt: "booking-confirmed-at",
  appointmentAt: "appointment-at",
  closedAt: "closed-at",
  disposition: "closure-disposition",
  provenance: "closure-provenance",
  legacyReview: "legacy-review",
} as const;

const OWN = [
  ...Object.values(WORK_FIELDS),
  "request-version",
  "request-origin",
  "form-locale",
  "preferred-office",
  "preferred-time",
  "requester",
  "patient-link",
  "last-activity",
  "retention-hold-at",
  "decision",
  "earlier-call",
] as const;

const time = z.iso.datetime().nullable();
const workSchema = z.strictObject({
  state: z.enum(REQUEST_STATES),
  callAgainAt: time,
  bookingConfirmedAt: time,
  appointmentAt: time,
  closedAt: time,
  closureReason: z.enum(CLOSURE_REASONS).nullable(),
  closureDisposition: z.string().nullable(),
  closureProvenance: z.string().nullable(),
  legacyReviewRequired: z.boolean(),
});

const author = z.union([z.object({ id: z.string() }), z.object({ email: z.string() })]);

const decisionSchema = z.object({
  id: z.uuid(),
  command: z.enum(WORKFLOW_COMMAND_KINDS),
  from: z.enum(REQUEST_STATES),
  to: z.enum(REQUEST_STATES),
  reason: z.string().nullable(),
  callAgainAt: time,
  appointmentAt: time,
  undoes: z.string().nullable(),
  provenance: z.enum(["legacy_review", "migration", "staff"]),
  version: z.int().positive(),
  prior: workSchema,
  at: z.iso.datetime(),
  by: author,
});

const callSchema = z.object({
  id: z.uuid(),
  outcome: z.enum(CONTACT_OUTCOMES),
  callAgainAt: time,
  by: author,
  at: z.iso.datetime(),
});

const recordSchema = z.object({
  version: z.int().positive(),
  work: workSchema,
  decisions: z.array(decisionSchema),
  earlierCalls: z.array(callSchema),
  origin: z.enum(["staff", "website"]),
  locale: z.string(),
  receivedAt: z.iso.datetime(),
  location: z.enum(REQUEST_LOCATIONS),
  preferredTime: z.enum(REQUEST_TIMES),
  requesterId: z.string(),
  answersId: z.string(),
});

const decisionExtension = (decision: Decision): Extension =>
  extGroup("decision", [
    ...extString("id", decision.id),
    ...extCode("command", decision.command),
    ...extCode("from", decision.from),
    ...extCode("to", decision.to),
    ...extCode("reason", decision.reason),
    ...extInstant("call-again-at", decision.callAgainAt),
    ...extInstant("appointment-at", decision.appointmentAt),
    ...extString("undoes", decision.undoes),
    ...extCode("provenance", decision.provenance),
    ...extInteger("request-version", decision.version),
    ...extString("prior", JSON.stringify(decision.prior)),
    ...extInstant("at", decision.at),
    { url: extensionUrl("by"), valueReference: authorRef(decision.by) },
  ]);

const decisionIn = (group: Extension) => ({
  id: stringIn(group, "id"),
  command: codeOf(group, "command"),
  from: codeOf(group, "from"),
  to: codeOf(group, "to"),
  reason: codeOf(group, "reason"),
  callAgainAt: instantIn(group, "call-again-at"),
  appointmentAt: instantIn(group, "appointment-at"),
  undoes: stringIn(group, "undoes"),
  provenance: codeOf(group, "provenance"),
  version: integerIn(group, "request-version"),
  prior: jsonOf(stringIn(group, "prior")),
  at: instantIn(group, "at"),
  by: authorIn(extensionOf(group, "by")?.valueReference),
});

const callExtension = (call: EarlierCall): Extension =>
  extGroup("earlier-call", [
    ...extString("id", call.id),
    ...extCode("outcome", call.outcome),
    ...extInstant("call-again-at", call.callAgainAt),
    ...extInstant("at", call.at),
    { url: extensionUrl("by"), valueReference: authorRef(call.by) },
  ]);

const callIn = (group: Extension) => ({
  id: stringIn(group, "id"),
  outcome: codeOf(group, "outcome"),
  callAgainAt: instantIn(group, "call-again-at"),
  at: instantIn(group, "at"),
  by: authorIn(extensionOf(group, "by")?.valueReference),
});

function jsonOf(text: string | null): unknown {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return null;
  }
}

/** The standard Task status nearest to where a request stands, for a reader who knows only FHIR. */
function statusOf({ state, closureReason }: RequestWork): Task["status"] {
  if (state === "new") return "requested";
  if (state !== "closed") return "in-progress";
  return closureReason === null || closureReason === CONTACT_COMPLETION_REASON
    ? "completed"
    : "cancelled";
}

/* FHIR refuses a Task that was last touched before it was written, which two servers whose clocks
   differ by a moment can produce. The extension below keeps the time as it was recorded. */
const noEarlier = (at: string, floor: string) => (Date.parse(at) < Date.parse(floor) ? floor : at);

/** The Task that holds a request, keeping whatever else its last version carried. */
export function toTask(request: RequestRecord, current?: Task): Task {
  const { work, activity, patientId, link, requesterId, appointmentId } = request;
  const { statusReason: _reason, output: _output, note: _note, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "Task",
    status: statusOf(work),
    intent: "order",
    code: codeable(SYSTEM.task, TASK_CODE),
    businessStatus: codeable(SYSTEM.requestState, work.state),
    ...(work.closureReason === null
      ? {}
      : { statusReason: codeable(SYSTEM.closure, work.closureReason) }),
    focus: refTo("QuestionnaireResponse", request.answersId),
    for: patientId === null ? refTo("Person", requesterId) : refTo("Patient", patientId),
    authoredOn: request.receivedAt,
    ...(activity === null ? {} : { lastModified: noEarlier(activity.at, request.receivedAt) }),
    ...(request.notes.length === 0
      ? {}
      : {
          note: request.notes.map(({ id, by, at, text }) => ({
            id,
            authorReference: authorRef(by),
            time: at,
            text,
          })),
        }),
    ...(appointmentId === null
      ? {}
      : {
          output: [
            {
              type: codeable(SYSTEM.task, "appointment"),
              valueReference: refTo("Appointment", appointmentId),
            },
          ],
        }),
    extension: [
      ...otherExtensions(current, OWN),
      ...extInteger("request-version", request.version),
      ...extCode("request-origin", request.origin),
      ...extCode("form-locale", request.locale),
      ...extCode("preferred-office", request.location),
      ...extCode("preferred-time", request.preferredTime),
      ...extReference("requester", "Person", requesterId),
      ...extInstant(WORK_FIELDS.callAgainAt, work.callAgainAt),
      ...extInstant(WORK_FIELDS.bookingConfirmedAt, work.bookingConfirmedAt),
      ...extInstant(WORK_FIELDS.appointmentAt, work.appointmentAt),
      ...extInstant(WORK_FIELDS.closedAt, work.closedAt),
      ...extString(WORK_FIELDS.disposition, work.closureDisposition),
      ...extString(WORK_FIELDS.provenance, work.closureProvenance),
      ...extBoolean(WORK_FIELDS.legacyReview, work.legacyReviewRequired ? true : null),
      ...extInstant("retention-hold-at", request.heldAt),
      ...(activity === null
        ? []
        : [
            extGroup("last-activity", [
              ...extInstant("at", activity.at),
              ...(activity.by === null
                ? []
                : [{ url: extensionUrl("by"), valueReference: authorRef(activity.by) }]),
            ]),
          ]),
      ...(link === null
        ? []
        : [
            extGroup("patient-link", [
              ...extInstant("at", link.at),
              { url: extensionUrl("by"), valueReference: authorRef(link.by) },
            ]),
          ]),
      ...request.decisions.map((decision) => decisionExtension(decision)),
      ...request.earlierCalls.map((call) => callExtension(call)),
    ],
  };
}

/** The request a Task holds. One that does not read is an incident, never a request left out. */
export function fromTask(task: Stored<Task>): StoredRequest {
  const parsed = recordSchema.safeParse({
    version: integerIn(task, "request-version"),
    work: {
      state: codeIn(task.businessStatus, SYSTEM.requestState),
      callAgainAt: instantIn(task, WORK_FIELDS.callAgainAt),
      bookingConfirmedAt: instantIn(task, WORK_FIELDS.bookingConfirmedAt),
      appointmentAt: instantIn(task, WORK_FIELDS.appointmentAt),
      closedAt: instantIn(task, WORK_FIELDS.closedAt),
      closureReason: codeIn(task.statusReason, SYSTEM.closure),
      closureDisposition: stringIn(task, WORK_FIELDS.disposition),
      closureProvenance: stringIn(task, WORK_FIELDS.provenance),
      legacyReviewRequired: booleanIn(task, WORK_FIELDS.legacyReview) === true,
    },
    decisions: extensionsOf(task, "decision").map((group) => decisionIn(group)),
    earlierCalls: extensionsOf(task, "earlier-call").map((group) => callIn(group)),
    origin: codeOf(task, "request-origin"),
    locale: codeOf(task, "form-locale"),
    receivedAt: isoOf(task.authoredOn),
    location: codeOf(task, "preferred-office"),
    preferredTime: codeOf(task, "preferred-time"),
    requesterId: referenceIn(task, "requester", "Person"),
    answersId: idFrom(task.focus, "QuestionnaireResponse"),
  });
  if (!parsed.success) throw new MedplumFailure("integrity");
  const activity = extensionOf(task, "last-activity");
  const activityAt = instantIn(activity, "at");
  const link = extensionOf(task, "patient-link");
  const linkedAt = instantIn(link, "at");
  const linkedBy = authorIn(extensionOf(link, "by")?.valueReference);
  return {
    ...parsed.data,
    id: task.id,
    task,
    notes: (task.note ?? []).flatMap(({ id, authorReference, time: at, text }) => {
      const by = authorIn(authorReference);
      const written = isoOf(at);
      return id === undefined || by === null || written === null
        ? []
        : [{ id, by, at: written, text }];
    }),
    patientId: idFrom(task.for, "Patient"),
    link: linkedAt === null || linkedBy === null ? null : { at: linkedAt, by: linkedBy },
    appointmentId: idFrom(task.output?.at(0)?.valueReference, "Appointment"),
    activity:
      activityAt === null
        ? null
        : { at: activityAt, by: authorIn(extensionOf(activity, "by")?.valueReference) },
    heldAt: instantIn(task, "retention-hold-at"),
  };
}

const isoOf = (value: string | undefined): string | null =>
  value === undefined ? null : new Date(value).toISOString();

/** A request after someone worked it: the decision joins its history and moves its version on. */
export function withDecision(
  request: RequestRecord,
  taken: {
    readonly work: RequestWork;
    readonly command: RequestDecision["command"];
    readonly reason: string | null;
    readonly undoes?: string;
    readonly by: Author;
    readonly at: string;
  },
): RequestRecord {
  const { work, command, reason, undoes = null, by, at } = taken;
  const version = request.version + 1;
  return {
    ...request,
    version,
    work,
    activity: { at, by },
    decisions: [
      ...request.decisions,
      {
        id: randomUUID(),
        command,
        from: request.work.state,
        to: work.state,
        reason,
        callAgainAt: work.callAgainAt,
        appointmentAt: work.appointmentAt,
        undoes,
        provenance: command === "classify_legacy_closure" ? "legacy_review" : "staff",
        version,
        prior: request.work,
        at,
        by,
      },
    ],
  };
}

/** A request with a note added. Its version stays: nobody's open card goes out of date. */
export function withNote(
  request: RequestRecord,
  { text, by, at }: Omit<RequestNote, "id">,
): RequestRecord {
  return {
    ...request,
    notes: [...request.notes, { id: randomUUID(), by, at, text }],
    activity: { at, by },
  };
}
