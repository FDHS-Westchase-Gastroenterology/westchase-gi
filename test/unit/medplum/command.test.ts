import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { z } from "zod";

import { CommandPending, operationStatus, runCommand } from "@/platform/medplum/command";
import type { Command } from "@/platform/medplum/command";
import { MedplumFailure } from "@/platform/medplum/failure";
import { codeable } from "@/platform/medplum/fhir";
import { SYSTEM } from "@/platform/medplum/names";
import { versionOf } from "@/platform/medplum/receipt";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";

const replySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), taskId: z.string(), version: z.string() }),
  z.object({ ok: z.literal(false), code: z.enum(["forbidden", "idempotency_conflict", "taken"]) }),
]);

const KEY = "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001";

let medplum: TestMedplum;
let staffId: string;

/** A command that makes one Task, and refuses when there is one already. */
function makeTask(over: { key?: string; note?: string; actorId?: string } = {}) {
  const note = over.note ?? "first";
  return {
    identity: "requests",
    family: "test",
    actor: { kind: "staff", id: over.actorId ?? staffId },
    key: over.key ?? KEY,
    intent: { signing: { label: "test-command" }, fields: () => ({ command: { note } }) },
    reply: replySchema,
    allow: (member) => member?.active === true,
    refusals: {
      forbidden: { ok: false, code: "forbidden" },
      conflict: { ok: false, code: "idempotency_conflict" },
    },
    async decide({ reader, tx }) {
      const tasks = await reader.all("Task", {});
      if (tasks.matches.length > 0) return { refuse: { ok: false, code: "taken" } };
      const task = tx.create({
        resourceType: "Task",
        status: "requested",
        intent: "order",
        code: codeable(SYSTEM.task, "appointment-request"),
        description: note,
      });
      return {
        answer: { ok: true, taskId: task, version: versionOf(task) },
        audit: { action: "test.make", effect: "C", about: [task], details: { count: 1 } },
      };
    },
  } satisfies Command<z.output<typeof replySchema>>;
}

const isCommit = (request: Request) =>
  request.method === "POST" && /^\/fhir\/R4\/?$/u.test(new URL(request.url).pathname);

async function stored() {
  const [tasks, basics, events] = await Promise.all([
    medplum.records.all("Task"),
    medplum.records.all("Basic"),
    medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|business` }),
  ]);
  return { tasks, receipts: basics.length - 1, events: events.length };
}

beforeEach(async () => {
  medplum = await startMedplum();
  staffId = (await medplum.staff()).id;
});

void describe("a guarded command", () => {
  void it("commits its change, its receipt and its audit event together", async () => {
    const answer = await runCommand(makeTask());
    assert.equal(answer.ok, true);
    const { tasks, receipts, events } = await stored();
    assert.equal(tasks.length, 1);
    assert.deepEqual([receipts, events], [1, 1]);
    assert.deepEqual(answer, {
      ok: true,
      taskId: tasks[0].id,
      version: tasks[0].meta.versionId,
    });
  });

  void it("answers a repeat with the first result, after the record has moved on", async () => {
    const first = await runCommand(makeTask());
    const [task] = (await stored()).tasks;
    await medplum.records.update({ ...task, status: "completed" });
    assert.deepEqual(await runCommand(makeTask()), first);
    assert.equal((await stored()).receipts, 1);
  });

  void it("refuses a key that was used for something else", async () => {
    await runCommand(makeTask());
    assert.deepEqual(await runCommand(makeTask({ note: "second" })), {
      ok: false,
      code: "idempotency_conflict",
    });
    assert.equal((await stored()).tasks.length, 1);
  });

  void it("keeps two people's keys apart", async () => {
    const other = await medplum.staff();
    await runCommand(makeTask());
    assert.deepEqual(await runCommand(makeTask({ actorId: other.id })), {
      ok: false,
      code: "taken",
    });
  });

  void it("lets only one of two commands that saw the same state commit", async () => {
    const answers = await Promise.all([
      runCommand(makeTask({ key: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0002" })),
      runCommand(makeTask({ key: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0003" })),
    ]);
    assert.equal(answers.filter(({ ok }) => ok).length, 1);
    const { tasks, receipts, events } = await stored();
    assert.deepEqual([tasks.length, receipts, events], [1, 1, 1]);
  });

  void it("gives one result to the same command sent several times at once", async () => {
    const answers = await Promise.all(
      Array.from({ length: 4 }, async () => runCommand(makeTask())),
    );
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.equal((await stored()).tasks.length, 1);
  });

  void it("recovers the result of a commit whose answer was lost", async () => {
    let lost = 0;
    medplum.interfere(async (request, forward) => {
      const response = await forward();
      if (!isCommit(request) || lost > 0) return response;
      lost += 1;
      throw new TypeError("fetch failed");
    });
    const answer = await runCommand(makeTask());
    assert.equal(answer.ok, true);
    assert.equal(lost, 1);
    assert.equal((await stored()).tasks.length, 1);
  });

  void it("says the outcome is unknown while the store stays silent, and recovers it later", async () => {
    medplum.interfere(async (request, forward) => {
      await forward();
      if (isCommit(request)) silent = true;
      if (silent) throw new TypeError("fetch failed");
      return forward();
    });
    let silent = false;
    let handle = "";
    await assert.rejects(runCommand(makeTask()), (error) => {
      assert.ok(error instanceof CommandPending);
      ({ handle } = error);
      return true;
    });
    medplum.interfere(null);
    assert.equal(await operationStatus(handle, "requests"), "committed");
    assert.equal((await runCommand(makeTask())).ok, true);
    assert.equal((await stored()).tasks.length, 1);
  });

  void it("changes nothing when one part of it is refused", async () => {
    const command = makeTask();
    await assert.rejects(
      runCommand({
        ...command,
        async decide(state) {
          const decision = await command.decide(state);
          // A FHIR reference cannot be empty, so the server refuses this entry and the rest with it.
          state.tx.create({
            resourceType: "Slot",
            schedule: {},
            status: "busy",
            start: "soon",
            end: "",
          });
          return decision;
        },
      }),
      (error) => error instanceof MedplumFailure && error.kind === "refused",
    );
    const { tasks, receipts, events } = await stored();
    assert.deepEqual([tasks.length, receipts, events], [0, 0, 0]);
  });

  void it("runs for nobody whose access was taken away", async () => {
    const [access] = await medplum.records.all("PractitionerRole");
    await runCommand(makeTask());
    await medplum.records.update({ ...access, active: false });
    assert.deepEqual(await runCommand(makeTask()), { ok: false, code: "forbidden" });
  });
});
