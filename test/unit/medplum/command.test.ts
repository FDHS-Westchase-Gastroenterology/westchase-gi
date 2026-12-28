import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { z } from "zod";

import {
  answerWithCode,
  CommandPending,
  failed,
  operationStatus,
  refuse,
  runCommand,
} from "@/platform/medplum/command";
import type { Command } from "@/platform/medplum/command";
import { MedplumFailure } from "@/platform/medplum/failure";
import { SYSTEM } from "@/platform/medplum/names";
import { versionOf } from "@/platform/medplum/receipt";

import { isCommit, startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";

const replySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), personId: z.string(), version: z.string() }),
  z.object({ ok: z.literal(false), code: z.enum(["forbidden", "idempotency_conflict", "taken"]) }),
]);

const KEY = "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0001";

let medplum: TestMedplum;
let staffId: string;

/** A command that adds one person, and refuses when there is one already. */
function addPerson(over: { key?: string; note?: string; actorId?: string } = {}) {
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
      const people = await reader.all("Person", {});
      if (people.matches.length > 0) return { refuse: { ok: false, code: "taken" } };
      const person = tx.create({ resourceType: "Person", active: true, name: [{ text: note }] });
      return {
        answer: { ok: true, personId: person, version: versionOf(person) },
        audit: { action: "test.add", effect: "C", about: [person], details: { count: 1 } },
      };
    },
  } satisfies Command<z.output<typeof replySchema>>;
}

async function stored() {
  const [people, basics, events] = await Promise.all([
    medplum.records.all("Person"),
    medplum.records.all("Basic"),
    medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|business` }),
  ]);
  return { people, receipts: basics.length - 1, events: events.length };
}

beforeEach(async () => {
  medplum = await startMedplum();
  staffId = (await medplum.staff()).id;
});

void describe("a guarded command", () => {
  void it("commits its change, its receipt and its audit event together", async () => {
    const answer = await runCommand(addPerson());
    assert.equal(answer.ok, true);
    const { people, receipts, events } = await stored();
    assert.equal(people.length, 1);
    assert.deepEqual([receipts, events], [1, 1]);
    assert.deepEqual(answer, {
      ok: true,
      personId: people[0].id,
      version: people[0].meta.versionId,
    });
  });

  void it("answers a repeat with the first result, after the record has moved on", async () => {
    const first = await runCommand(addPerson());
    const [person] = (await stored()).people;
    await medplum.records.update({ ...person, active: false });
    assert.deepEqual(await runCommand(addPerson()), first);
    assert.equal((await stored()).receipts, 1);
  });

  void it("refuses a key that was used for something else", async () => {
    await runCommand(addPerson());
    assert.deepEqual(await runCommand(addPerson({ note: "second" })), {
      ok: false,
      code: "idempotency_conflict",
    });
    assert.equal((await stored()).people.length, 1);
  });

  void it("keeps two people's keys apart", async () => {
    const other = await medplum.staff();
    await runCommand(addPerson());
    assert.deepEqual(await runCommand(addPerson({ actorId: other.id })), {
      ok: false,
      code: "taken",
    });
  });

  void it("lets only one of two commands that saw the same state commit", async () => {
    const answers = await Promise.all([
      runCommand(addPerson({ key: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0002" })),
      runCommand(addPerson({ key: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0003" })),
    ]);
    assert.equal(answers.filter(({ ok }) => ok).length, 1);
    const { people, receipts, events } = await stored();
    assert.deepEqual([people.length, receipts, events], [1, 1, 1]);
  });

  void it("gives one result to the same command sent several times at once", async () => {
    const answers = await Promise.all(
      Array.from({ length: 4 }, async () => runCommand(addPerson())),
    );
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.equal((await stored()).people.length, 1);
  });

  for (const [what, lose] of [
    ["was lost", async () => Promise.reject(new TypeError("fetch failed"))],
    [
      "is the load balancer's own",
      async () => Promise.resolve(new Response("<h1>502 Bad Gateway</h1>", { status: 502 })),
    ],
  ] as const) {
    void it(`recovers the result of a commit whose answer ${what}`, async () => {
      let lost = 0;
      medplum.interfere(async (request, forward) => {
        const response = await forward();
        if (!isCommit(request) || lost > 0) return response;
        lost += 1;
        return lose();
      });
      const answer = await runCommand(addPerson());
      assert.equal(answer.ok, true);
      assert.equal(lost, 1);
      assert.equal((await stored()).people.length, 1);
    });
  }

  void it("says the outcome is unknown while the store stays silent, and recovers it later", async () => {
    medplum.interfere(async (request, forward) => {
      await forward();
      if (isCommit(request)) silent = true;
      if (silent) throw new TypeError("fetch failed");
      return forward();
    });
    let silent = false;
    let handle = "";
    await assert.rejects(runCommand(addPerson()), (error) => {
      assert.ok(error instanceof CommandPending);
      ({ handle } = error);
      return true;
    });
    medplum.interfere(null);
    assert.equal(await operationStatus(handle, "requests"), "committed");
    assert.equal((await runCommand(addPerson())).ok, true);
    assert.equal((await stored()).people.length, 1);
  });

  void it("changes nothing when one part of it is refused", async () => {
    const command = addPerson();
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
    const { people, receipts, events } = await stored();
    assert.deepEqual([people.length, receipts, events], [0, 0, 0]);
  });

  void it("runs for nobody whose access was taken away", async () => {
    const [access] = await medplum.records.all("PractitionerRole");
    await runCommand(addPerson());
    await medplum.records.update({ ...access, active: false });
    assert.deepEqual(await runCommand(addPerson()), { ok: false, code: "forbidden" });
  });

  void it("maps refusal codes, pending commits and outages through answerWithCode", async () => {
    const codedSchema = z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), personId: z.string(), version: z.string() }),
      z.object({
        ok: z.literal(false),
        code: z.enum(["forbidden", "idempotency_conflict", "taken", "pending", "unavailable"]),
        currentVersion: z.string().optional(),
      }),
    ]);
    assert.deepEqual(failed("taken"), { ok: false, code: "taken" });
    assert.equal("currentVersion" in failed("taken"), false);
    assert.deepEqual(failed("taken", 4), { ok: false, code: "taken", currentVersion: "4" });
    assert.deepEqual(refuse("taken", 2), {
      refuse: { ok: false, code: "taken", currentVersion: "2" },
    });

    const coded = (over: { key?: string; note?: string; actorId?: string } = {}) => ({
      ...addPerson(over),
      reply: codedSchema,
      refusals: { forbidden: "forbidden", conflict: "idempotency_conflict" } as const,
    });

    // Forbidden refusal maps via refusals.forbidden.
    assert.deepEqual(await answerWithCode({ ...coded(), allow: () => false }), {
      ok: false,
      code: "forbidden",
    });

    // Commit whose outcome stays unknown maps to pending, and replays cleanly once reachable.
    let silent = false;
    medplum.interfere(async (request, forward) => {
      await forward();
      if (isCommit(request)) silent = true;
      if (silent) throw new TypeError("fetch failed");
      return forward();
    });
    assert.deepEqual(await answerWithCode(coded()), { ok: false, code: "pending" });
    medplum.interfere(null);

    assert.equal((await answerWithCode(coded())).ok, true);
    assert.deepEqual(await answerWithCode(coded({ note: "different" })), {
      ok: false,
      code: "idempotency_conflict",
    });

    // Outage maps to unavailable.
    medplum.interfere(async () => Promise.resolve(new Response("down", { status: 503 })));
    assert.deepEqual(await answerWithCode(coded({ key: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0010" })), {
      ok: false,
      code: "unavailable",
    });
    medplum.interfere(null);

    // Unexpected non-outage bugs still propagate.
    await assert.rejects(
      answerWithCode({
        ...coded({ key: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0012" }),
        decide: async (): Promise<never> => Promise.reject(new RangeError("unexpected bug")),
      }),
      RangeError,
    );
  });
});
