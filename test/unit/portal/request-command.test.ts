import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { requestCommandInputSchema } from "@/domains/requests/contract/command";
import type { RequestCommand } from "@/domains/requests/contract/command";
import { executeRequestCommand } from "@/domains/requests/server/commands";
import type { JsonObject } from "@/platform/json";
import {
  INITIAL_DRAFT,
  cardReadoutFor,
  cardReducer,
  commandFor,
  savedMessage,
} from "@/portal/parts/request-record/record-card-model";
import type { CardAnswer, FollowUp } from "@/portal/parts/request-record/record-card-model";

const ACTOR = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "staff@mock.com",
  role: "staff",
} as const;
// Tuesday, 10:00 in the practice.
const NOW = new Date("2026-12-01T15:00:00Z");
const TODAY = "2026-12-01";
const input = (command: RequestCommand) => ({
  requestId: "00000000-0000-4000-8000-000000000008",
  expectedVersion: 3,
  idempotencyKey: "00000000-0000-4000-8000-000000000002",
  command,
});

/** Runs a command against a database that gives `reply`, and returns what each side said. */
async function run(command: RequestCommand, reply: JsonObject, now = NOW) {
  const sent: JsonObject[] = [];
  const db = createClient("https://database.example.test", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (_url, init) => {
        const body = z.string().parse(init?.body);
        sent.push(
          z.object({ p_decision: z.record(z.string(), z.json()) }).parse(JSON.parse(body))
            .p_decision,
        );
        return Promise.resolve(Response.json(reply));
      },
    },
  });
  return { outcome: await executeRequestCommand(ACTOR, input(command), now, db), sent };
}

const draft = (answer: CardAnswer, followUp: FollowUp = "call", day = "") => ({
  answer,
  followUp,
  day,
});

/** What every decision holds unless its command sets it. */
const DECISION = {
  occurredAt: NOW.toISOString(),
  callAgainAt: null,
  bookingConfirmedAt: null,
  appointmentAt: null,
  closedAt: null,
  closureReason: null,
  legacyReviewRequired: false,
};

void describe("what the card records", () => {
  before(() => {
    process.env.WORKFLOW_COMMAND_HMAC_KEY = "made-up-key-not-a-secret";
  });

  const CASES = [
    {
      draft: draft("no_answer", "call", TODAY),
      decision: {
        command: "record_contact_attempt",
        state: "contacted",
        callAgainAt: "2026-12-01T18:00:00.000Z",
        reasonCode: "no_answer",
      },
      said: "No answer recorded for Fictional Patient — back this afternoon.",
    },
    {
      draft: draft("contacted", "call", "2026-12-04"),
      decision: {
        command: "record_contact_attempt",
        state: "contacted",
        callAgainAt: "2026-12-04T14:00:00.000Z",
        reasonCode: "reached_follow_up",
      },
      said: "Contacted recorded for Fictional Patient — back Friday morning.",
    },
    {
      draft: draft("no_answer", "none"),
      decision: {
        command: "record_contact_and_close",
        state: "closed",
        closedAt: NOW.toISOString(),
        closureReason: "no_further_contact",
        reasonCode: "no_answer",
      },
      said: "No answer recorded for Fictional Patient. Request closed.",
    },
    {
      draft: draft("contacted", "none"),
      decision: {
        command: "record_contact_and_close",
        state: "closed",
        closedAt: NOW.toISOString(),
        closureReason: "no_further_contact",
        reasonCode: "reached",
      },
      said: "Contacted recorded for Fictional Patient. Request closed.",
    },
    {
      draft: draft("not_actionable"),
      decision: {
        command: "close_request",
        state: "closed",
        closedAt: NOW.toISOString(),
        closureReason: "not_actionable",
        reasonCode: "not_actionable",
      },
      said: "Fictional Patient is Closed.",
    },
  ];
  for (const { draft: chosen, decision, said } of CASES) {
    void it(`${chosen.answer}, ${chosen.followUp}`, async () => {
      const command = commandFor(chosen, TODAY);
      assert.ok(command !== null);
      assert.equal(requestCommandInputSchema.safeParse(input(command)).success, true);
      const callAgainAt = decision.callAgainAt ?? null;
      // Postgres also names the state and version it wrote, which nothing reads.
      const { outcome, sent } = await run(command, {
        ok: true,
        callAgainAt,
        state: "x",
        version: 4,
      });
      assert.deepEqual(sent, [{ ...DECISION, ...decision }]);
      assert.deepEqual(outcome, { ok: true, callAgainAt });
      assert.equal(savedMessage(command, "Fictional Patient", callAgainAt, NOW), said);
    });
  }

  void it("sends a retry after its day has passed, so the saved receipt can answer", async () => {
    const command = commandFor(draft("no_answer", "call", "2026-12-04"), TODAY);
    assert.ok(command !== null);
    const saved = { ok: true, callAgainAt: "2026-12-04T14:00:00+00:00" };
    const { outcome, sent } = await run(command, saved, new Date("2026-12-09T15:00:00Z"));
    assert.equal(sent[0]?.callAgainAt, null);
    assert.deepEqual(outcome, saved);
  });

  void it("passes a refusal on, and answers unavailable to a reply it does not know", async () => {
    const refused = { ok: false, code: "stale_version" };
    const close = { kind: "close_request", reason: "not_actionable" } as const;
    assert.deepEqual((await run(close, { ...refused, current: { version: 9 } })).outcome, refused);
    const unknown = { ok: false, code: "unavailable" };
    assert.deepEqual((await run(close, { ok: false, code: "surprise" })).outcome, unknown);
    assert.deepEqual((await run(close, { ok: true })).outcome, unknown);
  });

  void it("has no command for an unfinished answer or a booking", () => {
    const beyond = "2027-03-02";
    for (const day of ["", "2026-11-30", beyond]) {
      assert.equal(commandFor(draft("contacted", "call", day), TODAY), null);
      assert.equal(cardReadoutFor(draft("contacted", "call", day), TODAY)?.missing, true);
    }
    assert.ok(commandFor(draft("contacted", "call", "2027-03-01"), TODAY) !== null);
    assert.equal(commandFor(draft("booked"), TODAY), null);
    assert.equal(commandFor(INITIAL_DRAFT, TODAY), null);
  });

  void it("keeps a picked day across answers, and asks to call again each time", () => {
    const answer = (from: typeof INITIAL_DRAFT, next: CardAnswer) =>
      cardReducer(from, { type: "answer", answer: next, today: TODAY });
    const picked = draft("no_answer", "none", "2026-12-04");
    assert.deepEqual(answer(picked, "contacted"), draft("contacted", "call", "2026-12-04"));
    assert.deepEqual(answer({ ...picked, day: "2026-11-30" }, "contacted"), draft("contacted"));
  });
});

void describe("request command input", () => {
  const refused: [string, unknown][] = [
    [
      "a callback with no day",
      { kind: "record_contact_attempt", outcome: "no_answer", callAgain: null },
    ],
    ["an unknown outcome", { kind: "record_contact_and_close", outcome: "reached_follow_up" }],
    ["a reason the card does not offer", { kind: "close_request", reason: "wont_schedule" }],
    ["a field no command has", { kind: "close_request", reason: "not_actionable", state: "new" }],
    ["a command that is gone", { kind: "confirm_booking_handoff", appointment: {} }],
  ];
  for (const [name, command] of refused) {
    void it(`refuses ${name}`, () => {
      const close = input({ kind: "close_request", reason: "not_actionable" });
      assert.equal(requestCommandInputSchema.safeParse({ ...close, command }).success, false);
    });
  }
});
