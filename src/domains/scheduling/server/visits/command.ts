import "server-only";

import { saveRequest } from "@/domains/requests/server/commands";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import {
  appointmentCommandInputSchema,
  schedulingCommandOutcomeSchema,
} from "@/domains/scheduling/contract/commands";
import type {
  AppointmentCommandInput,
  SchedulingCommandOutcome,
} from "@/domains/scheduling/contract/commands";
import { heldBy } from "@/domains/scheduling/server/discovery";
import type { VisitChange, VisitRecord } from "@/domains/scheduling/server/model";
import { readPractice } from "@/domains/scheduling/server/practice";
import type { Practice } from "@/domains/scheduling/server/practice";
import { reservationSlots } from "@/domains/scheduling/server/records/calendar-slots";
import { toAppointment } from "@/domains/scheduling/server/records/visit-record";
import type { Visit } from "@/domains/scheduling/server/records/visit-record";
import { SCHEDULING_SIGNING } from "@/domains/scheduling/server/signing";
import { asJsonObject, asJsonString } from "@/platform/json";
import type { JsonObject } from "@/platform/json";
import { connectAs } from "@/platform/medplum/clients";
import { answerCommand, readPrior } from "@/platform/medplum/command";
import type { CommandState, Decision } from "@/platform/medplum/command";
import type { CommandIntent } from "@/platform/medplum/command-signature";
import { MedplumFailure } from "@/platform/medplum/failure";
import { FhirReader } from "@/platform/medplum/search";
import type { Transaction } from "@/platform/medplum/transaction";
import type { Actor } from "@/platform/session/auth";
import { sameSpans } from "@/platform/time/intervals";
import { MINUTE_MS } from "@/platform/time/practice-clock";

import { coordinate, coordinateUndo, requestAfter, requestAnswer } from "./coordination";
import type { Coordination, MovedRequest } from "./coordination";
import { reserve } from "./reservation";
import type { Reservation } from "./reservation";
import { booked, changed } from "./target";
import type { Target } from "./target";
import { outdated, refuse, resolved } from "./visit-command";
import type { Booking, VisitCommand, VisitIntent } from "./visit-command";
import { readVisit, readVisitChanges } from "./visit-history";

/* Everything staff do to a visit. The visit, the time it holds, the request it was booked from,
   the receipt and the audit event are saved together or not at all. */

/* The coordination fields joined these commands after signatures were stored, so a command without
   them signs as it did before they existed. */
const SIGNING = {
  ...SCHEDULING_SIGNING,
  omitWhenNull: ["requestVersion", "callAgainOn", "requestOutcome"],
} as const;

/** The area these commands' keys belong to. */
const FAMILY = "scheduling";

/** What an appointment command promises to be: the day and time staff named, not the instant they
 * came to. */
export const appointmentIntent = (
  actor: Pick<Actor, "id">,
  command: VisitIntent,
): CommandIntent => ({
  signing: SIGNING,
  fields: () => ({ actorId: actor.id, action: "command", command }),
});

/** Whether Undo has to take time on the calendar again: the visit held none, or other time. */
const takesTime = (visit: Visit, target: Target) =>
  target.status !== "cancelled" &&
  (visit.status === "cancelled" ||
    visit.providerId !== target.providerId ||
    visit.officeId !== target.officeId ||
    !sameSpans([heldBy(visit)], [heldBy({ ...visit, ...target })]));

/** Lets go of the time a visit holds. */
async function release({ reader, tx }: CommandState, { slotIds }: Visit): Promise<void> {
  const slots = await reader.many("Slot", slotIds);
  if (slots.length !== slotIds.length) throw new MedplumFailure("integrity");
  for (const slot of slots) tx.release(slot);
}

/** Holds a visit's time and names the slots that hold it. */
function hold(
  tx: Transaction,
  { offices, providers }: Practice,
  { providerId, officeId }: Target,
  { startsAt, timing }: Reservation,
): readonly string[] {
  const provider = providers.find(({ id }) => id === providerId);
  const office = offices.find(({ id }) => id === officeId);
  if (provider === undefined || office === undefined) throw new MedplumFailure("integrity");
  return reservationSlots(provider, office, startsAt, timing).map((slot) =>
    tx.create({ ...slot, id: undefined }),
  );
}

const serviceOf = ({ types }: Practice, { typeId, officeId }: Target): string => {
  const service = types.find(({ id }) => id === typeId)?.services.get(officeId);
  if (service === undefined) throw new MedplumFailure("integrity");
  return service.id;
};

/** A visit as the change record keeps it: who, where and when, and nothing anybody wrote. */
const factsOf = (visit: Omit<VisitRecord, "change">): JsonObject => ({
  patientId: visit.patientId,
  providerId: visit.providerId,
  locationId: visit.officeId,
  appointmentTypeId: visit.typeId,
  sourceRequestId: visit.requestId,
  startsAt: visit.startsAt,
  endsAt: visit.endsAt,
  durationMinutes: visit.durationMinutes,
  bufferBeforeMinutes: visit.bufferBeforeMinutes,
  bufferAfterMinutes: visit.bufferAfterMinutes,
  status: visit.status,
});

/** A visit as the log tells of it: when, where, with whom and how it stands. */
export const loggedVisit = (visit: Omit<VisitRecord, "change">): JsonObject => ({
  starts_at: visit.startsAt,
  status: visit.status,
  provider_id: visit.providerId,
  location_id: visit.officeId,
  type_id: visit.typeId,
});

/** What the change did to the request, for the log: one event tells both sides. */
const requestFacts = (request: StoredRequest, { next, decision }: MovedRequest): JsonObject => ({
  id: request.id,
  command: decision,
  from: request.work.state,
  to: next.work.state,
  prior_version: request.version,
  version: next.version,
});

interface Evidence {
  readonly command: VisitCommand;
  readonly reference: string;
  readonly before: Visit | null;
  readonly after: VisitRecord;
  readonly request: JsonObject | null;
  /** The kinds of visit it is and was, each as its office offers it. */
  readonly services: readonly string[];
  /** The command an Undo takes back. */
  readonly undid: VisitCommand["kind"] | null;
}

/** The audit event and the change record of a command. */
const evidenceOf = ({ command, reference, before, after, request, services, undid }: Evidence) => ({
  audit: {
    action: `appointment.${command.kind}`,
    ...(undid === null ? {} : { undid: `appointment.${undid}` }),
    effect: before === null ? ("C" as const) : ("U" as const),
    about: [
      ...new Set([
        reference,
        ...(after.requestId === null ? [] : [`Task/${after.requestId}`]),
        `Practitioner/${after.providerId}`,
        ...(before === null ? [] : [`Practitioner/${before.providerId}`]),
        ...(before === null ? [] : [`Location/${before.officeId}`]),
        `Location/${after.officeId}`,
        ...services.map((id) => `HealthcareService/${id}`),
      ]),
    ],
    details: {
      entity: "appointment",
      version: after.version,
      before: before === null ? null : loggedVisit(before),
      after: loggedVisit(after),
      compensates_change_id: after.change.undoes,
      ...(request === null ? {} : { request }),
    },
    patientId: after.patientId,
  },
  facts: {
    entity: "appointment",
    // A new visit has no id until it is saved; the log takes it from what the change is about.
    ...(before === null ? {} : { id: before.id }),
    version: after.version,
    before: before === null ? null : factsOf(before),
    after: factsOf(after),
    request,
  },
});

/** A command that may go ahead, but for the time it needs. */
interface Settled {
  readonly command: VisitCommand;
  /** The visit as it is; null for a booking. */
  readonly visit: Visit | null;
  readonly target: Target;
  readonly coordination: Coordination;
  /** The change this one takes back. */
  readonly undoes: Pick<VisitChange, "command" | "id"> | null;
}

/** Puts a visit, its time and its request into the transaction. */
async function save(
  state: CommandState,
  { command, visit, target, coordination, undoes }: Settled,
): Promise<Decision<SchedulingCommandOutcome>> {
  const { reader, tx, now } = state;
  const by = { id: state.member?.id ?? "" };
  const practice = await readPractice(reader);
  const placing = command.kind === "book" || command.kind === "reschedule" ? command : null;
  const isCancelled = target.status === "cancelled";
  const needsTime = placing !== null || (visit !== null && takesTime(visit, target));
  const reservation = needsTime
    ? await reserve({ reader, practice }, target, { placing, movedId: visit?.id ?? null })
    : null;
  if (reservation !== null && "refuse" in reservation) return reservation;
  const { request, isMoved } = coordination;
  const moved =
    request === null || !isMoved
      ? null
      : requestAfter(request, command, { startsAt: target.startsAt, by, now });
  if (moved !== null && "refuse" in moved) return moved;

  if (visit !== null && (needsTime || isCancelled)) await release(state, visit);
  const slotIds =
    reservation === null
      ? isCancelled
        ? []
        : (visit?.slotIds ?? [])
      : hold(tx, practice, target, reservation);
  const { durationMinutes, bufferBeforeMinutes, bufferAfterMinutes } =
    reservation?.timing ?? target;
  const after: VisitRecord = {
    ...target,
    durationMinutes,
    bufferBeforeMinutes,
    bufferAfterMinutes,
    endsAt: new Date(Date.parse(target.startsAt) + durationMinutes * MINUTE_MS).toISOString(),
    version: (visit?.version ?? 0) + 1,
    change: {
      id: tx.changeId,
      command: command.kind,
      at: now.toISOString(),
      by,
      undoes: undoes?.id ?? null,
      requestVersion: moved?.next.version ?? null,
    },
  };
  const service = { serviceId: serviceOf(practice, target), slotIds };
  const reference =
    visit === null
      ? tx.create({ ...toAppointment(after, service), id: undefined })
      : tx.update(visit.resource, toAppointment(after, service, visit.resource));
  const id = visit?.id ?? reference;
  if (request !== null && moved !== null) {
    saveRequest(tx, request, { ...moved.next, appointmentId: isCancelled ? null : id });
  }
  return {
    answer: {
      ok: true,
      entity: "appointment",
      id,
      version: String(after.version),
      ...(request !== null && target.requestManaged
        ? { request: requestAnswer(request.id, moved?.next ?? request) }
        : {}),
    },
    ...evidenceOf({
      command,
      reference,
      before: visit,
      after,
      request: request === null || moved === null ? null : requestFacts(request, moved),
      services: [
        ...(visit === null ? [] : [serviceOf(practice, visit)]),
        serviceOf(practice, target),
      ],
      undid: undoes?.command ?? null,
    }),
    ...(undoes === null ? {} : { undoes: undoes.id }),
  };
}

async function decideBooking(
  state: CommandState,
  command: Booking,
): Promise<Decision<SchedulingCommandOutcome>> {
  const coordination = await coordinate(state.reader, command, null);
  if ("refuse" in coordination) return coordination;
  const target = booked(command, state.now);
  if ("refuse" in target) return target;
  return save(state, { command, visit: null, target, coordination, undoes: null });
}

/** The visit before the change Undo takes back, and that change. */
async function lastChange({ reader }: CommandState, visit: Visit) {
  const changes = await readVisitChanges(reader, visit.id);
  const last = changes.find(({ version }) => version === visit.version);
  if (last === undefined) throw new MedplumFailure("integrity");
  const before = changes.find(({ version }) => version === visit.version - 1) ?? null;
  // Every change but the booking has a visit from before it.
  if ((before === null) !== (last.change.command === "book")) throw new MedplumFailure("integrity");
  return { before, undoes: last.change };
}

async function decideChange(
  state: CommandState,
  command: Exclude<VisitCommand, Booking>,
): Promise<Decision<SchedulingCommandOutcome>> {
  const { reader, now } = state;
  const visit = await readVisit(reader, command.id);
  if (visit === null) return refuse("not_found");
  const asked = await coordinate(reader, command, visit);
  if ("refuse" in asked) return asked;
  if (String(visit.version) !== command.expectedVersion) {
    return outdated("stale_version", visit.version);
  }
  const isUndo = command.kind === "undo";
  const { before, undoes } = isUndo
    ? await lastChange(state, visit)
    : { before: null, undoes: null };
  const target = changed(visit, command, { before, now });
  if ("refuse" in target) return target;
  const coordination = isUndo ? coordinateUndo(asked, visit) : asked;
  if ("refuse" in coordination) return coordination;
  return save(state, { command, visit, target, coordination, undoes });
}

/**
 * Whom a booking under this key was made for, or null when there was none. A booking that also
 * registers its patient asks this first, because the request may have moved on since.
 */
export async function bookedPatient(
  actor: Pick<Actor, "id">,
  idempotencyKey: string,
): Promise<string | null> {
  const reader = new FhirReader(await connectAs("scheduling"));
  const prior = await readPrior(reader, { family: FAMILY, actorId: actor.id, key: idempotencyKey });
  return asJsonString(asJsonObject(asJsonObject(prior?.facts)?.after)?.patientId);
}

/** Books, moves, cancels, checks in, completes, marks missed, or undoes one appointment. */
export async function executeAppointmentCommand(
  actor: Actor,
  input: Readonly<AppointmentCommandInput>,
): Promise<SchedulingCommandOutcome> {
  const parsed = appointmentCommandInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_command" };
  const { idempotencyKey, command: intent } = parsed.data;
  // What is signed is the day and time staff named; retries keep their original meaning.
  const command = resolved(intent);
  if (command === null) return { ok: false, code: "invalid_local_time" };
  return answerCommand<SchedulingCommandOutcome>(
    {
      identity: "scheduling",
      family: FAMILY,
      actor: { kind: "staff", id: actor.id },
      key: idempotencyKey,
      intent: appointmentIntent(actor, intent),
      reply: schedulingCommandOutcomeSchema,
      allow: (member) => member !== null,
      refusals: {
        forbidden: { ok: false, code: "unauthorized" },
        conflict: { ok: false, code: "idempotency_conflict" },
      },
      decide: async (state) =>
        command.kind === "book" ? decideBooking(state, command) : decideChange(state, command),
    },
    { pending: { ok: false, code: "pending" }, unavailable: { ok: false, code: "unavailable" } },
  );
}
