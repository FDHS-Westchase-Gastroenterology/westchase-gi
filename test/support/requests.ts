import { randomUUID } from "node:crypto";

import { toDelivery } from "@/domains/notifications/server/deliveries";
import type { StoredRecipient } from "@/domains/notifications/server/practice-recipients";
import { withRecipients } from "@/domains/notifications/server/practice-recipients";
import type { RequestCommand } from "@/domains/requests/contract/command";
import { SUBMISSION_FIELD } from "@/domains/requests/contract/intake";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import { createRequest, issueSubmission, processIntake } from "@/domains/requests/server/intake";
import { fromTask } from "@/domains/requests/server/request-task";
import type { StoredRequest } from "@/domains/requests/server/request-task";
import type { JsonObject } from "@/platform/json";

import type { TestMedplum, TestStaff } from "./medplum";

/* What the tests of requests share. Every person and address in here is fictional. */

export const PATIENT = {
  name: "Maria Delgado",
  phone: "813-555-0142",
  email: "maria.delgado@mock.com",
  location: "tampa",
  time: "morning",
  message: "Fictional reason for the visit",
  locale: "en",
  sourcePath: "/en/appointment",
} as const;

/** The website form as a browser sends it, with an identity of its own. */
export const formWith = (over: JsonObject = {}): JsonObject => ({
  ...PATIENT,
  [SUBMISSION_FIELD]: issueSubmission(),
  ...over,
});

/** Holds deferred work the way `after()` does, until the test says the reply has gone out. */
export function heldWork() {
  const tasks: (() => Promise<void>)[] = [];
  return {
    tasks,
    defer: (task: () => Promise<void>) => {
      tasks.push(task);
    },
    run: async () => {
      await Promise.all(tasks.map(async (task) => task()));
    },
  };
}

/** Puts these addresses on the practice's list, in this order, and returns their ids. */
export async function listRecipients(
  { records }: TestMedplum,
  recipients: readonly { readonly email: string; readonly active?: boolean }[],
): Promise<readonly string[]> {
  const [practice] = await records.all("Organization");
  const listed = recipients.map(({ email, active = true }, index): StoredRecipient => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    email,
    label: null,
    active,
    addedAt: new Date(Date.UTC(2027, 0, 4, 14, index)).toISOString(),
  }));
  const next = withRecipients(practice, listed);
  await records.update({ ...next, id: practice.id, meta: practice.meta });
  return listed.map(({ id }) => id);
}

/** Every notification delivery currently stored in Medplum. */
export const deliveries = async ({ records }: TestMedplum) =>
  (await records.all("Communication")).map((message) => toDelivery(message));

/** Every stored request, newest first. */
export async function storedRequests({ records }: TestMedplum): Promise<readonly StoredRequest[]> {
  const tasks = await records.all("Task");
  return tasks
    .map((task) => fromTask(task))
    .toSorted((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export async function requestWith(medplum: TestMedplum, id: string): Promise<StoredRequest> {
  const found = (await storedRequests(medplum)).find((request) => request.id === id);
  if (found === undefined) throw new Error("There is no such request");
  return found;
}

let visitors = 0;
/** A visitor from an address of their own, so tests do not use up each other's limit. */
export const visitor = (): Headers => {
  visitors += 1;
  return new Headers({ "x-forwarded-for": `203.0.113.${visitors % 250}` });
};

/** A request sent through the website, and its id. Its emails wait until `run`. */
export async function receiveRequest(medplum: TestMedplum, over: JsonObject = {}) {
  const work = heldWork();
  const before = new Set((await storedRequests(medplum)).map(({ id }) => id));
  const { status } = await processIntake(formWith(over), visitor(), false, work.defer);
  if (status !== 201) throw new Error(`The form was answered with ${status}`);
  const added = (await storedRequests(medplum)).find(({ id }) => !before.has(id));
  if (added === undefined) throw new Error("The form saved nothing");
  return { id: added.id, run: work.run };
}

/** A request staff took by phone, and its id. */
export async function takeRequest(actor: TestStaff, name: string = PATIENT.name): Promise<string> {
  const { phone, email, location, time, message } = PATIENT;
  const saved = await createRequest(actor, {
    idempotencyKey: randomUUID(),
    request: { name, phone, email, location, time, message },
  });
  if (!saved.ok) throw new Error(`The request was not saved: ${saved.code}`);
  return saved.requestId;
}

export const NOT_ACTIONABLE = { kind: "close_request", reason: "not_actionable" } as const;

/** Decides something about a request that has to work. */
export async function decideRequest(
  actor: TestStaff,
  requestId: string,
  command: RequestCommand,
  { expectedVersion = "1", now }: { readonly expectedVersion?: string; readonly now?: Date } = {},
): Promise<void> {
  const input = { requestId, expectedVersion, idempotencyKey: randomUUID(), command };
  const saved = await executeRequestCommand(actor, input, now);
  if (!saved.ok) throw new Error(`${command.kind} was refused: ${saved.code}`);
}
