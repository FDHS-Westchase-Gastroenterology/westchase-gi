import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { z } from "zod";

import { commandInput, dateSchema, failureSchema, outcome } from "@/platform/contract";
import { MedplumFailure } from "@/platform/medplum/failure";
import { SYSTEM } from "@/platform/medplum/names";
import { answerRead, readerOf } from "@/platform/session/answer-read";
import { PortalAuthorizationError } from "@/platform/session/auth";
import { PortalUnavailableError } from "@/platform/session/availability";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";

let medplum: TestMedplum;
let staffId: string;

const querySchema = z.object({ id: z.uuid() });
const readFailure = failureSchema(["invalid", "not_found", "unavailable"]);
const readOutcome = outcome(readFailure, { id: z.uuid(), count: z.number().int() });
type ReadAnswer = z.output<typeof readOutcome>;

beforeEach(async () => {
  medplum = await startMedplum();
  staffId = (await medplum.staff()).id;
});

void describe("portal reads and shared contracts", () => {
  void it("short-circuits invalid questions with a frozen answer before reading or auditing", async () => {
    const reader = await medplum.readerAs("staff");
    let assembled = false;
    let showed = false;
    const read = readerOf({
      action: "test.read",
      input: querySchema,
      invalid: { ok: false, code: "invalid" },
      assemble: async (): Promise<ReadAnswer> => {
        assembled = true;
        return Promise.resolve({ ok: false, code: "not_found" });
      },
      shows: () => {
        showed = true;
        return { about: "Patient/1", count: 1 };
      },
    });

    const answer = await read({ id: staffId }, { id: "not-a-uuid" }, reader);
    assert.deepEqual(answer, { ok: false, code: "invalid" });
    assert.equal(Object.isFrozen(answer), true);
    assert.deepEqual([assembled, showed], [false, false]);
    const audits = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|access` });
    assert.equal(audits.length, 0);
  });

  void it("skips access evidence on refused answers and records it on found answers", async () => {
    const reader = await medplum.readerAs("staff");
    const id = "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0099";
    let showedCalls = 0;
    const read = readerOf({
      action: "test.read",
      input: querySchema,
      invalid: { ok: false, code: "invalid" },
      assemble: async (_reader, input): Promise<ReadAnswer> =>
        Promise.resolve(
          input.id === id ? { ok: true, id, count: 2 } : { ok: false, code: "not_found" },
        ),
      shows: (answer) => {
        showedCalls += 1;
        return { about: `Patient/${answer.id}`, count: answer.count };
      },
    });

    const missing = await read(
      { id: staffId },
      { id: "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0000" },
      reader,
    );
    assert.deepEqual(missing, { ok: false, code: "not_found" });
    assert.equal(showedCalls, 0);

    const found = await read({ id: staffId }, { id }, reader);
    assert.deepEqual(found, { ok: true, id, count: 2 });
    assert.equal(showedCalls, 1);
    const audits = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|access` });
    assert.equal(audits.length, 1);
  });

  void it("maps service outages to unavailable while letting authorization errors propagate", async () => {
    const reader = await medplum.readerAs("staff");
    for (const outage of [new MedplumFailure("unavailable"), new PortalUnavailableError()]) {
      const answer = await answerRead(
        { id: staffId },
        {
          action: "test.outage",
          reader,
          assemble: async (): Promise<ReadAnswer> => Promise.reject(outage),
          shows: () => null,
        },
      );
      assert.deepEqual(answer, { ok: false, code: "unavailable" });
    }

    await assert.rejects(
      answerRead(
        { id: staffId },
        {
          action: "test.auth",
          reader,
          assemble: async (): Promise<ReadAnswer> =>
            Promise.reject(new PortalAuthorizationError(403)),
          shows: () => null,
        },
      ),
      PortalAuthorizationError,
    );
  });

  void it("keeps contract outcomes symmetrically frozen and rejects zero-year dates and extra keys", () => {
    const id = "0d5ce8f0-4a5e-4f63-9a52-0f3b1f4b0099";
    assert.equal(Object.isFrozen(readOutcome.parse({ ok: true, id, count: 1 })), true);
    assert.equal(Object.isFrozen(readOutcome.parse({ ok: false, code: "not_found" })), true);
    assert.equal(dateSchema.safeParse("0000-01-01").success, false);
    assert.equal(dateSchema.safeParse("2027-01-06").success, true);
    const inputSchema = commandInput(z.strictObject({ kind: z.literal("ping") }));
    assert.equal(
      inputSchema.safeParse({ idempotencyKey: id, command: { kind: z.literal("ping") }, extra: 1 })
        .success,
      false,
    );
  });
});
