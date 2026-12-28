import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { requestCommandInputSchema } from "@/domains/requests/contract/command";
import type { RequestCommand } from "@/domains/requests/contract/command";
import { addNote, executeRequestCommand } from "@/domains/requests/server/commands";
import { SYSTEM } from "@/platform/medplum/names";
import {
  INITIAL_DRAFT,
  cardReadoutFor,
  cardReducer,
  commandFor,
  failureFor,
  savedMessage,
} from "@/portal/parts/request-record/record-card-model";
import type { CardAnswer, FollowUp } from "@/portal/parts/request-record/record-card-model";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";
import { requestWith, takeRequest } from "../../support/requests";

// Tuesday, 10:00 in the practice.
const NOW = new Date("2026-12-01T15:00:00Z");
const TODAY = "2026-12-01";
const KEY = "00000000-0000-4000-8000-000000000002";
const NOT_ACTIONABLE = { kind: "close_request", reason: "not_actionable" } as const;
const NO_ANSWER = {
  kind: "record_contact_attempt",
  outcome: "no_answer",
  callAgain: { kind: "day", date: "2026-12-04" },
} as const;

const input = (command: RequestCommand, requestId = "00000000-0000-4000-8000-000000000008") => ({
  requestId,
  expectedVersion: "1",
  idempotencyKey: KEY,
  command,
});

let medplum: TestMedplum;
let robin: TestStaff;
let requestId: string;

beforeEach(async () => {
  medplum = await startMedplum();
  robin = await medplum.staff();
  requestId = await takeRequest(robin);
});

const request = async () => requestWith(medplum, requestId);
const run = async (command: RequestCommand, over: object = {}, now = NOW) =>
  executeRequestCommand(robin, { ...input(command, requestId), ...over }, now);

/** What the activity log holds about this action, as facts. */
async function logged(action: string) {
  const events = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|business` });
  return events
    .filter((event) => event.subtype?.at(0)?.code === action)
    .map((event): unknown => {
      const details = event.extension?.find(({ url }) => url.endsWith("/details"))?.valueString;
      return JSON.parse(details ?? "null");
    });
}

const draft = (answer: CardAnswer, followUp: FollowUp = "call", day = "") => ({
  answer,
  followUp,
  day,
});

/** Every field of a request that a decision leaves empty unless it sets it. */
const WORK = {
  callAgainAt: null,
  bookingConfirmedAt: null,
  appointmentAt: null,
  closedAt: null,
  closureReason: null,
  closureDisposition: null,
  closureProvenance: null,
  legacyReviewRequired: false,
};

void describe("what the card records", () => {
  const CASES = [
    {
      draft: draft("no_answer", "call", TODAY),
      reason: "no_answer",
      work: {
        state: "contacted",
        callAgainAt: "2026-12-01T18:00:00.000Z",
      },
      said: "No answer recorded for Fictional Patient — back this afternoon.",
    },
    {
      draft: draft("contacted", "call", "2026-12-04"),
      reason: "reached_follow_up",
      work: {
        state: "contacted",
        callAgainAt: "2026-12-04T14:00:00.000Z",
      },
      said: "Contacted recorded for Fictional Patient — back Friday morning.",
    },
    {
      draft: draft("no_answer", "none"),
      reason: "no_answer",
      work: {
        state: "closed",
        closedAt: NOW.toISOString(),
        closureReason: "no_further_contact",
      },
      said: "No answer recorded for Fictional Patient. Request closed.",
    },
    {
      draft: draft("contacted", "none"),
      reason: "reached",
      work: {
        state: "closed",
        closedAt: NOW.toISOString(),
        closureReason: "no_further_contact",
      },
      said: "Contacted recorded for Fictional Patient. Request closed.",
    },
    {
      draft: draft("not_actionable"),
      reason: "not_actionable",
      work: {
        state: "closed",
        closedAt: NOW.toISOString(),
        closureReason: "not_actionable",
      },
      said: "Fictional Patient is Closed.",
    },
  ];
  for (const { draft: chosen, reason, work, said } of CASES) {
    void it(`${chosen.answer}, ${chosen.followUp}`, async () => {
      const command = commandFor(chosen, TODAY);
      assert.ok(command !== null);
      assert.equal(requestCommandInputSchema.safeParse(input(command)).success, true);
      const callAgainAt = work.callAgainAt ?? null;
      assert.deepEqual(await run(command), { ok: true, callAgainAt });
      assert.equal(savedMessage(command, "Fictional Patient", callAgainAt, NOW), said);

      const saved = await request();
      assert.equal(saved.version, 2);
      assert.deepEqual(saved.work, { ...WORK, ...work });
      assert.deepEqual(saved.activity, { at: NOW.toISOString(), by: { id: robin.id } });
      const [decision] = saved.decisions;
      assert.deepEqual(
        [decision.command, decision.reason, decision.from, decision.to, decision.version],
        [command.kind, reason, "new", work.state, 2],
      );
      assert.equal(decision.prior.state, "new");
      assert.deepEqual(await logged("request.workflow_command"), [
        { command: command.kind, from: "new", to: work.state, resulting_version: 2 },
      ]);
    });
  }

  void it("answers a retry with its first result after its day has passed", async () => {
    const first = await run(NO_ANSWER);
    assert.deepEqual(first, { ok: true, callAgainAt: "2026-12-04T14:00:00.000Z" });
    const later = new Date("2026-12-09T15:00:00Z");
    assert.deepEqual(await run(NO_ANSWER, {}, later), first);
    assert.equal((await request()).version, 2);
    // The same choice is no longer one that can be made.
    assert.deepEqual(
      await run(NO_ANSWER, { expectedVersion: "2", idempotencyKey: randomUUID() }, later),
      { ok: false, code: "invalid_command" },
    );
  });

  void it("refuses what does not fit the request, and writes nothing", async () => {
    const refusal = async (over: object, command: RequestCommand = NOT_ACTIONABLE) => {
      const outcome = await run(command, { idempotencyKey: randomUUID(), ...over });
      return outcome.ok ? "saved" : outcome.code;
    };
    assert.equal(await refusal({ expectedVersion: "2" }), "stale_version");
    assert.equal(await refusal({ requestId: randomUUID() }), "not_found");
    assert.equal((await request()).version, 1);

    assert.equal(await refusal({ idempotencyKey: KEY }), "saved");
    assert.equal(await refusal({ expectedVersion: "2" }), "invalid_command");
    assert.equal(await refusal({ idempotencyKey: KEY }, NO_ANSWER), "idempotency_conflict");
    assert.equal((await request()).decisions.length, 1);
  });

  void it("lets one of two colleagues decide, and tells the other their card is old", async () => {
    const alex = await medplum.staff("admin", "Alex Example");
    const decide = async (actor: TestStaff) =>
      executeRequestCommand(
        actor,
        { ...input(NOT_ACTIONABLE, requestId), idempotencyKey: randomUUID() },
        NOW,
      );
    const outcomes = await Promise.all([decide(robin), decide(alex)]);
    assert.deepEqual(outcomes.map((outcome) => (outcome.ok ? "saved" : outcome.code)).toSorted(), [
      "saved",
      "stale_version",
    ]);
    assert.equal((await request()).version, 2);
  });

  void it("finds out about a lost answer, and says pending while it cannot", async () => {
    const isCommit = (sent: Request) =>
      sent.method === "POST" && /^\/fhir\/R4\/?$/u.test(new URL(sent.url).pathname);
    let silent = false;
    medplum.interfere(async (sent, forward) => {
      if (silent) throw new TypeError("fetch failed");
      const answer = await forward();
      if (!isCommit(sent)) return answer;
      silent = true;
      throw new TypeError("fetch failed");
    });
    assert.deepEqual(await run(NOT_ACTIONABLE), { ok: false, code: "pending" });
    medplum.interfere(null);
    // The card asks again with the key it already used, and hears what became of it.
    assert.deepEqual(await run(NOT_ACTIONABLE), { ok: true, callAgainAt: null });
    assert.equal((await request()).version, 2);
  });

  void it("takes nothing from someone whose account was switched off", async () => {
    const access = await medplum.records.all("PractitionerRole");
    await Promise.all(
      access.map(async (role) => medplum.records.update({ ...role, active: false })),
    );
    assert.deepEqual(await run(NOT_ACTIONABLE), { ok: false, code: "unauthorized" });
    assert.equal((await request()).version, 1);
  });

  void it("saves the note with the decision, and its text nowhere else", async () => {
    const note = "Fictional note about the call";
    await run(NOT_ACTIONABLE, { note });
    const saved = await request();
    assert.deepEqual(
      saved.notes.map(({ text, by }) => [text, by]),
      [[note, { id: robin.id }]],
    );
    const others = await Promise.all([
      medplum.records.all("Basic"),
      medplum.records.all("AuditEvent"),
    ]);
    assert.ok(!JSON.stringify(others).includes(note));
  });

  void it("says that nothing was saved only when the server said so", () => {
    const unknown = failureFor("pending");
    assert.match(unknown.message, /may already be saved/u);
    assert.equal(unknown.refresh, true);
    for (const code of ["unavailable", "invalid_command", "unauthorized"] as const) {
      const failure = failureFor(code);
      assert.match(failure.message, /Nothing was recorded/u);
      assert.equal(failure.refresh, false);
    }
    assert.equal(failureFor("stale_version").refresh, true);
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

void describe("a note on its own", () => {
  void it("is saved once for its key, and leaves a colleague's open card valid", async () => {
    const note = { requestId, note: "Fictional note", idempotencyKey: randomUUID() };
    assert.equal(await addNote(robin, note), true);
    assert.equal(await addNote(robin, note), true);
    const saved = await request();
    assert.deepEqual(
      saved.notes.map(({ text }) => text),
      ["Fictional note"],
    );
    assert.equal(saved.version, 1);
    assert.deepEqual(await logged("request.note"), [{ length: note.note.length }]);
    assert.equal((await run(NOT_ACTIONABLE)).ok, true);
    assert.equal((await request()).notes.length, 1);
  });

  void it("is not saved for a request that does not exist", async () => {
    assert.equal(await addNote(robin, { requestId: randomUUID(), note: "Nowhere" }), false);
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
