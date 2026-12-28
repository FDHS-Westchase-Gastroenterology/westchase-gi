import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { REQUEST_LOCATIONS } from "@/domains/practice/request-locations";
import { REQUEST_TIMES } from "@/domains/requests/contract/intake";
import {
  CLOSURE_REASONS,
  CONTACT_COMPLETION_REASON,
  CONTACT_OUTCOMES,
  REQUEST_STATES,
  WORKFLOW_COMMAND_KINDS,
} from "@/domains/requests/contract/workflow";
import {
  codeable,
  codeIn,
  extString,
  idFrom,
  isoOf,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Stored, Task } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import {
  code,
  fields,
  flag,
  group,
  groups,
  instant,
  native,
  orNone,
  orNull,
  reference,
  text,
  version,
  whole,
} from "@/platform/medplum/record-fields";
import type { Field, RecordOf } from "@/platform/medplum/record-fields";
import { author, authorIn, authorRef } from "@/platform/session/member";
import type { Author } from "@/platform/session/member";

/* An appointment request as a `Task`. The Task is where a request stands: its state, its
   decisions and its notes. What the patient wrote stays whole in the `QuestionnaireResponse` it
   focuses on, and who they said they were in the `Person` it names, whether or not a patient
   record is linked later. */

const work = fields({
  state: native(z.enum(REQUEST_STATES)),
  callAgainAt: orNull(instant("call-again-at")),
  bookingConfirmedAt: orNull(instant("booking-confirmed-at")),
  /** When the appointment is. Null while booked means the time is unknown, never "no visit". */
  appointmentAt: orNull(instant("appointment-at")),
  closedAt: orNull(instant("closed-at")),
  closureReason: native(z.enum(CLOSURE_REASONS).nullable()),
  /** What the portal before this one called the closure, kept as it was. */
  closureDisposition: orNull(text("closure-disposition", z.string())),
  closureProvenance: orNull(text("closure-provenance", z.string())),
  /** A closure from before reasons existed, which staff still have to classify. */
  legacyReviewRequired: flag("legacy-review"),
});

/** Where a request stands. Each state holds exactly the fields that belong to it. */
export type RequestWork = RecordOf<typeof work>;

/** A value too deep for an extension, as text. */
const json = <Value>(name: string, schema: z.ZodType<Value>): Field<Value> => ({
  names: [name],
  schema,
  write: (value) => extString(name, JSON.stringify(value)),
  read: (element): unknown => {
    try {
      return JSON.parse(stringIn(element, name) ?? "");
    } catch {
      return null;
    }
  },
});

const decision = fields({
  id: text("id", z.uuid()),
  command: code("command", z.enum(WORKFLOW_COMMAND_KINDS)),
  from: code("from", z.enum(REQUEST_STATES)),
  to: code("to", z.enum(REQUEST_STATES)),
  reason: orNull(code("reason", z.string())),
  callAgainAt: orNull(instant("call-again-at")),
  appointmentAt: orNull(instant("appointment-at")),
  /** The decision this one undid. */
  undoes: orNull(text("undoes", z.string())),
  provenance: code("provenance", z.enum(["legacy_review", "migration", "staff"])),
  /** The request's version once it was taken. */
  version: version("request-version"),
  /** Where the request stood before, which is what Undo puts back. */
  prior: json("prior", z.strictObject(work.schema.shape)),
  at: instant("at"),
  by: author("by"),
});

/** One decision a request has taken. */
export type Decision = RecordOf<typeof decision>;

const earlierCall = fields({
  id: text("id", z.uuid()),
  outcome: code("outcome", z.enum(CONTACT_OUTCOMES)),
  callAgainAt: orNull(instant("call-again-at")),
  at: instant("at"),
  by: author("by"),
});

/** A call that was written down before calls moved a request on. No new one is ever added. */
export type EarlierCall = RecordOf<typeof earlierCall>;

export interface RequestNote {
  readonly id: string;
  readonly by: Author;
  readonly at: string;
  readonly text: string;
}

const request = fields({
  /** Moves on with every decision. A note or a link leaves it alone, so neither makes a
   * colleague's open card out of date. */
  version: version("request-version"),
  origin: code("request-origin", z.enum(["staff", "website"])),
  locale: code("form-locale", z.string()),
  location: code("preferred-office", z.enum(REQUEST_LOCATIONS)),
  preferredTime: code("preferred-time", z.enum(REQUEST_TIMES)),
  /** The Person who asked, as they described themselves. */
  requesterId: reference("requester", "Person"),
  work,
  /** Kept past its retention period, for a legal or clinical reason. */
  heldAt: orNull(instant("retention-hold-at")),
  /** When it was last worked, and by whom. */
  activity: orNone(group("last-activity", fields({ at: instant("at"), by: orNull(author("by")) }))),
  /** When staff linked it to a patient record, and who. */
  link: orNone(group("patient-link", fields({ at: instant("at"), by: author("by") }))),
  /** Oldest first. */
  decisions: groups("decision", decision),
  earlierCalls: groups("earlier-call", earlierCall),
  receivedAt: native(z.iso.datetime()),
  /** The QuestionnaireResponse that holds the answers as sent. */
  answersId: native(z.string()),
  /** The patient record staff linked it to. */
  patientId: native(z.string().nullable()),
  /** The calendar visit it was booked into. */
  appointmentId: native(z.string().nullable()),
});

export interface RequestRecord extends RecordOf<typeof request> {
  readonly notes: readonly RequestNote[];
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
export function toTask(record: RequestRecord, current?: Task): Task {
  const { state, closureReason } = record.work;
  const { activity, patientId, requesterId, appointmentId, receivedAt, notes } = record;
  const { statusReason: _reason, output: _output, note: _note, ...kept } = current ?? {};
  return {
    ...kept,
    resourceType: "Task",
    status: statusOf(record.work),
    intent: "order",
    code: codeable(SYSTEM.task, TASK_CODE),
    businessStatus: codeable(SYSTEM.requestState, state),
    ...(closureReason === null ? {} : { statusReason: codeable(SYSTEM.closure, closureReason) }),
    focus: refTo("QuestionnaireResponse", record.answersId),
    for: patientId === null ? refTo("Person", requesterId) : refTo("Patient", patientId),
    authoredOn: receivedAt,
    ...(activity === null ? {} : { lastModified: noEarlier(activity.at, receivedAt) }),
    ...(notes.length === 0
      ? {}
      : {
          note: notes.map(({ id, by, at, text: words }) => ({
            id,
            authorReference: authorRef(by),
            time: at,
            text: words,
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
    extension: request.write(record, current),
  };
}

/** The request a Task holds. */
export const fromTask = (task: Stored<Task>): StoredRequest => ({
  ...whole(request.schema, {
    ...request.read(task),
    work: {
      ...work.read(task),
      state: codeIn(task.businessStatus, SYSTEM.requestState),
      closureReason: codeIn(task.statusReason, SYSTEM.closure),
    },
    receivedAt: isoOf(task.authoredOn),
    answersId: idFrom(task.focus, "QuestionnaireResponse"),
    patientId: idFrom(task.for, "Patient"),
    appointmentId: idFrom(task.output?.at(0)?.valueReference, "Appointment"),
  }),
  id: task.id,
  task,
  notes: (task.note ?? []).flatMap(({ id, authorReference, time, text: words }) => {
    const by = authorIn(authorReference);
    const at = isoOf(time);
    return id === undefined || by === null || at === null ? [] : [{ id, by, at, text: words }];
  }),
});

/** A request after someone worked it: the decision joins its history and moves its version on. */
export function withDecision(
  current: RequestRecord,
  taken: {
    readonly work: RequestWork;
    readonly command: Decision["command"];
    readonly reason: string | null;
    readonly undoes?: string;
    readonly by: Author;
    readonly at: string;
  },
): RequestRecord {
  const { work: next, command, reason, undoes = null, by, at } = taken;
  const moved = current.version + 1;
  return {
    ...current,
    version: moved,
    work: next,
    activity: { at, by },
    decisions: [
      ...current.decisions,
      {
        id: randomUUID(),
        command,
        from: current.work.state,
        to: next.state,
        reason,
        callAgainAt: next.callAgainAt,
        appointmentAt: next.appointmentAt,
        undoes,
        provenance: command === "classify_legacy_closure" ? "legacy_review" : "staff",
        version: moved,
        prior: current.work,
        at,
        by,
      },
    ],
  };
}

/** A request with a note added. Its version stays: nobody's open card goes out of date. */
export function withNote(
  current: RequestRecord,
  { text: words, by, at }: Omit<RequestNote, "id">,
): RequestRecord {
  return {
    ...current,
    notes: [...current.notes, { id: randomUUID(), by, at, text: words }],
    activity: { at, by },
  };
}
