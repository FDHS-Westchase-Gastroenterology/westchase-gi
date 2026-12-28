import "server-only";

import { randomUUID } from "node:crypto";

import type { PortalEmailOutcome, SendPortalEmail } from "@/platform/email/email";
import { connectAs } from "@/platform/medplum/clients";
import type { Connect } from "@/platform/medplum/clients";
import { MedplumFailure } from "@/platform/medplum/failure";
import {
  codeable,
  codeOf,
  extCode,
  extensionOf,
  extInstant,
  extInteger,
  extString,
  idFrom,
  instantIn,
  integerIn,
  otherExtensions,
  refTo,
  stringIn,
} from "@/platform/medplum/fhir";
import type { Communication, Stored } from "@/platform/medplum/fhir";
import { IDENTIFIER, SYSTEM } from "@/platform/medplum/names";
import { assertWritable, readRevision } from "@/platform/medplum/revision";
import { FhirReader } from "@/platform/medplum/search";
import { Transaction } from "@/platform/medplum/transaction";
import { DAY_MS } from "@/platform/time/practice-clock";

import { NOTIFICATION_SUBJECT, notificationText } from "./messages";
import { readPractice, recipientsOf } from "./practice-recipients";

/* The outbox. A request commits together with one `Communication` for each address that is on, and
   nothing is sent before that. Whoever sends, the web server right after its reply or the worker
   on its next round, first claims the delivery by its version, so two senders never send one
   message twice. A send whose end nobody saw is left `unconfirmed` for a person to judge: the
   provider cannot be asked what became of it, so sending again could only guess. */

export const DELIVERY_STATES = [
  "pending",
  "processing",
  "delivered",
  "failed",
  "retry_pending",
  "exhausted",
  "unconfirmed",
  "cancelled",
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

const STATUS: Readonly<Record<DeliveryState, Communication["status"]>> = {
  pending: "preparation",
  processing: "in-progress",
  delivered: "completed",
  retry_pending: "on-hold",
  failed: "not-done",
  exhausted: "not-done",
  unconfirmed: "not-done",
  cancelled: "stopped",
};

const NEW_REQUEST = `${SYSTEM.delivery}|new-request`;
/** Longer than any send takes, so an expired lease means its holder is gone. */
const LEASE_MS = 2 * 60_000;
/** How long to wait after each try the provider turned away for now. */
const RETRY_AFTER_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const;
/** One round's work, so a worker run stays short and the next one takes the rest. */
const ROUND = 50;
const SETTLE_ATTEMPTS = 3;

const OWN = [
  "delivery-state",
  "delivery-attempts",
  "delivery-due-at",
  "delivery-lease-until",
  "delivery-settled-at",
  "delivery-outcome",
  "provider-message",
] as const;

export interface Delivery {
  readonly id: string;
  readonly record: Stored<Communication>;
  readonly requestId: string;
  readonly recipientId: string;
  readonly destination: string;
  readonly state: DeliveryState;
  readonly attempts: number;
  readonly intendedAt: string;
  readonly leaseUntil: string | null;
  readonly dueAt: string | null;
  readonly settledAt: string | null;
  /** The stable key the provider is given for this one message. */
  readonly key: string;
}

/** A message to one address about a new request, before anything became of it. */
interface Intended {
  readonly task: string;
  readonly practiceId: string;
  /** The id is null once the address was taken off the list for good. */
  readonly recipient: { readonly id: string | null; readonly email: string };
  readonly key: string;
  readonly at: string;
}

/** The record of a message and how far it got. */
export const toCommunication = (
  { task, practiceId, recipient, key, at }: Intended,
  step: DeliveryStep,
): Communication =>
  after(
    {
      resourceType: "Communication",
      identifier: [{ system: IDENTIFIER.delivery, value: key }],
      status: STATUS[step.state],
      category: [codeable(SYSTEM.delivery, "new-request")],
      basedOn: [{ reference: task }],
      recipient: [refTo("Organization", practiceId)],
      extension: [
        ...extString("delivery-recipient", recipient.id),
        ...extString("delivery-destination", recipient.email),
        ...extInstant("delivery-intended-at", at),
      ],
    },
    step,
  );

/** Adds the message one address will get about a new request, to be sent once it is saved. */
export function intendDelivery(tx: Transaction, message: Omit<Intended, "key">): void {
  const record = toCommunication(
    { ...message, key: randomUUID() },
    { state: "pending", attempts: 0 },
  );
  tx.create({ ...record, id: undefined });
}

const isState = (code: string | null): code is DeliveryState =>
  DELIVERY_STATES.some((state) => state === code);

export function toDelivery(record: Stored<Communication>): Delivery {
  const requestId = idFrom(record.basedOn?.at(0), "Task");
  const state = codeOf(record, "delivery-state");
  const destination = stringIn(record, "delivery-destination");
  const intendedAt = instantIn(record, "delivery-intended-at");
  if (requestId === null || !isState(state) || destination === null || intendedAt === null) {
    throw new MedplumFailure("integrity");
  }
  return {
    id: record.id,
    record,
    requestId,
    recipientId: stringIn(record, "delivery-recipient") ?? "",
    destination,
    state,
    attempts: integerIn(record, "delivery-attempts") ?? 0,
    intendedAt,
    leaseUntil: instantIn(record, "delivery-lease-until"),
    dueAt: instantIn(record, "delivery-due-at"),
    settledAt: instantIn(record, "delivery-settled-at"),
    key:
      record.identifier?.find(({ system }) => system === IDENTIFIER.delivery)?.value ?? record.id,
  };
}

/** How far a delivery got, and how it ended. */
export interface DeliveryStep {
  readonly state: DeliveryState;
  readonly attempts: number;
  readonly leaseUntil?: string;
  readonly dueAt?: string;
  readonly settledAt?: string;
  /** A stable word for how it ended, never the provider's own message. */
  readonly outcome?: string;
  readonly providerMessage?: string;
}

function after(record: Communication, step: DeliveryStep): Communication {
  const { sent: _sent, ...rest } = record;
  return {
    ...rest,
    status: STATUS[step.state],
    ...(step.state === "delivered" && step.settledAt !== undefined ? { sent: step.settledAt } : {}),
    extension: [
      ...otherExtensions(record, OWN),
      ...extCode("delivery-state", step.state),
      ...extInteger("delivery-attempts", step.attempts),
      ...extInstant("delivery-lease-until", step.leaseUntil ?? null),
      ...extInstant("delivery-due-at", step.dueAt ?? null),
      ...extInstant("delivery-settled-at", step.settledAt ?? null),
      ...extCode("delivery-outcome", step.outcome ?? null),
      ...extString("provider-message", step.providerMessage ?? null),
    ],
  };
}

type Written = Stored<Communication> | "overtaken";

/**
 * Moves a delivery on from the version that was read. When the answer is lost the record itself
 * says whether the change was made, by the mark it carries.
 */
async function move(
  connection: Awaited<ReturnType<Connect>>,
  record: Stored<Communication>,
  step: DeliveryStep,
): Promise<Written> {
  const tx = new Transaction();
  const next = after(record, step);
  const reference = tx.update(record, next);
  try {
    const committed = (await tx.commit(connection)).get(reference);
    if (committed === undefined) throw new MedplumFailure("ambiguous");
    return {
      ...next,
      id: record.id,
      meta: { ...record.meta, versionId: committed.versionId },
    };
  } catch (error) {
    if (!(error instanceof MedplumFailure)) throw error;
    if (error.kind === "precondition") return "overtaken";
    if (error.kind !== "ambiguous") throw error;
    const now = await new FhirReader(connection).read("Communication", record.id);
    if (now === null) return "overtaken";
    if (extensionOf(now, "change")?.valueString === tx.changeId) return now;
    // Not made as far as anyone can see. It may still land, and then its version is taken.
    if (now.meta.versionId !== record.meta.versionId) return "overtaken";
    throw error;
  }
}

/** Records how a send ended, trying again when the record store does not answer. */
async function settle(
  connection: Awaited<ReturnType<Connect>>,
  claimed: Stored<Communication>,
  step: DeliveryStep,
): Promise<void> {
  for (let turn = 1; ; turn += 1) {
    try {
      // Each try exists only because the one before it went unanswered.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await move(connection, claimed, step);
      return;
    } catch (error) {
      if (turn === SETTLE_ATTEMPTS) throw error;
    }
  }
}

/** What an outcome makes of a delivery. Only a message known not to have gone is tried again. */
function ended(outcome: PortalEmailOutcome, attempts: number, now: Date): DeliveryStep {
  const at = now.toISOString();
  if (outcome.status === "accepted") {
    return {
      state: "delivered",
      attempts,
      settledAt: at,
      outcome: "accepted",
      providerMessage: outcome.providerMessageId,
    };
  }
  const { reason } = outcome;
  switch (reason) {
    case "rejected":
      return { state: "failed", attempts, settledAt: at, outcome: reason };
    case "timed_out":
    case "transport_failure":
      return { state: "unconfirmed", attempts, settledAt: at, outcome: reason };
    case "rate_limited":
    case "unconfigured":
    default: {
      const wait = RETRY_AFTER_MS.at(attempts - 1);
      return wait === undefined
        ? { state: "exhausted", attempts, settledAt: at, outcome: reason }
        : {
            state: "retry_pending",
            attempts,
            dueAt: new Date(now.getTime() + wait).toISOString(),
            outcome: reason,
          };
    }
  }
}

export interface DeliveryServices {
  readonly sendEmail: SendPortalEmail;
  /** The portal's address, which is all a message says besides that a request waits. */
  readonly portalUrl: string | null;
  readonly connect?: Connect;
  readonly now?: () => Date;
}

export type DeliveryRound = Readonly<Partial<Record<DeliveryState, number>>>;

/**
 * Sends what is waiting: everything due, or one request's messages. Returns how many deliveries
 * ended in each state. Safe to run at any time, from any number of places at once. Nothing is sent
 * while an operator holds writes; it all waits for the first round after that.
 */
export async function deliver(
  { sendEmail, portalUrl, connect = connectAs, now = () => new Date() }: DeliveryServices,
  scope: { readonly requestId?: string } = {},
): Promise<DeliveryRound> {
  const connection = await connect("delivery-job");
  const reader = new FhirReader(connection);
  // A claim is a write like any other, though it leaves the practice revision where it is.
  assertWritable(await readRevision(reader));
  const [{ matches }, practice] = await Promise.all([
    reader.some(
      "Communication",
      {
        category: NEW_REQUEST,
        status: "preparation,on-hold,in-progress",
        _sort: "_lastUpdated",
        ...(scope.requestId === undefined ? {} : { "based-on": `Task/${scope.requestId}` }),
      },
      { count: ROUND },
    ),
    readPractice(reader),
  ]);
  const listed = new Set(recipientsOf(practice).map((recipient) => recipient.id));

  const one = async (delivery: Delivery): Promise<DeliveryState | null> => {
    const at = now();
    const { record, attempts } = delivery;
    const isPast = (time: string | null) => time !== null && Date.parse(time) <= at.getTime();
    if (delivery.state === "processing") {
      if (!isPast(delivery.leaseUntil)) return null;
      // Its sender is gone, and nothing says whether the message went out before it was.
      const settledAt = at.toISOString();
      const lost = await move(connection, record, {
        state: "unconfirmed",
        attempts,
        settledAt,
        outcome: "lease_expired",
      });
      return lost === "overtaken" ? null : "unconfirmed";
    }
    if (delivery.state === "retry_pending" && !isPast(delivery.dueAt)) return null;
    if (!listed.has(delivery.recipientId)) {
      const settledAt = at.toISOString();
      const dropped = { state: "cancelled", attempts, settledAt, outcome: "removed" } as const;
      return (await move(connection, record, dropped)) === "overtaken" ? null : "cancelled";
    }
    const claimed = await move(connection, record, {
      state: "processing",
      attempts: attempts + 1,
      leaseUntil: new Date(at.getTime() + LEASE_MS).toISOString(),
    });
    if (claimed === "overtaken") return null;
    const outcome: PortalEmailOutcome =
      portalUrl === null
        ? {
            status: "failed",
            provider: "application",
            reason: "unconfigured",
            providerStatusCode: null,
          }
        : await sendEmail({
            purpose: "appointment_notification",
            to: delivery.destination,
            subject: NOTIFICATION_SUBJECT,
            text: notificationText(portalUrl),
            idempotencyKey: delivery.key,
          });
    const step = ended(outcome, attempts + 1, now());
    await settle(connection, claimed, step);
    return step.state;
  };

  const states = await Promise.allSettled(matches.map(async (record) => one(toDelivery(record))));
  const round: Partial<Record<DeliveryState, number>> = {};
  for (const state of states) {
    if (state.status === "fulfilled" && state.value !== null) {
      round[state.value] = (round[state.value] ?? 0) + 1;
    }
  }
  const failure = states.find((state) => state.status === "rejected");
  if (failure !== undefined) throw new MedplumFailure("unavailable");
  return round;
}

/* A send settles within seconds of the request. One still waiting after this long lost its
   server before the send, or before the outcome was saved. */
const PENDING_GRACE_MS = 5 * 60_000;

const isTrouble = ({ state, intendedAt, dueAt, settledAt }: Delivery, now: Date) => {
  // A record can be younger than what it tells of, once it was moved here from elsewhere.
  if (now.getTime() - Date.parse(settledAt ?? dueAt ?? intendedAt) > DAY_MS) return false;
  if (state === "pending" || state === "processing") {
    return now.getTime() - Date.parse(intendedAt) > PENDING_GRACE_MS;
  }
  return state !== "delivered" && state !== "cancelled";
};

/** How many new-request emails from the last day staff cannot count on, or null when unread. */
export async function countUndelivered(reader: FhirReader, now: Date): Promise<number | null> {
  try {
    const { matches } = await reader.all("Communication", {
      category: NEW_REQUEST,
      status: "preparation,in-progress,on-hold,not-done",
      _lastUpdated: `ge${new Date(now.getTime() - DAY_MS).toISOString()}`,
    });
    return matches.filter((record) => isTrouble(toDelivery(record), now)).length;
  } catch (error) {
    if (error instanceof MedplumFailure) return null;
    throw error;
  }
}

/** Every message these requests led to, by request id. */
export async function readDeliveries(
  reader: FhirReader,
  requestIds: readonly string[],
): Promise<ReadonlyMap<string, readonly Delivery[]>> {
  const byRequest = new Map<string, Delivery[]>();
  const batches: string[][] = [];
  for (let start = 0; start < requestIds.length; start += 100) {
    batches.push(requestIds.slice(start, start + 100).map((id) => `Task/${id}`));
  }
  const pages = await Promise.all(
    batches.map(async (batch) =>
      reader.all("Communication", { category: NEW_REQUEST, "based-on": batch.join(",") }),
    ),
  );
  for (const record of pages.flatMap((page) => page.matches)) {
    const delivery = toDelivery(record);
    byRequest.set(delivery.requestId, [...(byRequest.get(delivery.requestId) ?? []), delivery]);
  }
  return byRequest;
}
