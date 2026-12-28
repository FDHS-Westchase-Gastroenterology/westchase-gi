import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";

import { WORKFLOW_COMMAND_KINDS } from "@/domains/requests/contract/workflow";
import { fromTask, toTask, withDecision, withNote } from "@/domains/requests/server/request-task";
import type { RequestRecord, RequestWork } from "@/domains/requests/server/request-task";
import { isWhole, NEW_WORK, workAfter } from "@/domains/requests/server/workflow-rules";
import type { RequestChange } from "@/domains/requests/server/workflow-rules";
import { MedplumFailure } from "@/platform/medplum/failure";

const AT = "2027-03-01T15:00:00.000Z";
const DAY = "2027-03-05T14:00:00.000Z";
const later = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString();

const CONTACTED: RequestWork = { ...NEW_WORK, state: "contacted", callAgainAt: DAY };
const STANDS = {
  new: NEW_WORK,
  contacted: CONTACTED,
  "contacted without a day": { ...CONTACTED, callAgainAt: null },
  booked: { ...NEW_WORK, state: "booked", bookingConfirmedAt: AT, appointmentAt: DAY },
  closed: { ...NEW_WORK, state: "closed", closedAt: AT, closureReason: "wont_schedule" },
  "closed before reasons": { ...NEW_WORK, state: "closed", legacyReviewRequired: true },
} as const satisfies Record<string, RequestWork>;
type Stand = keyof typeof STANDS;

const CHANGES = {
  "no answer": {
    command: "record_contact_attempt",
    outcome: "no_answer",
    callAgainAt: DAY,
  },
  "last call": { command: "record_contact_and_close", outcome: "reached" },
  booked: { command: "confirm_booking_handoff", appointmentAt: DAY },
  "not actionable": { command: "close_request", reason: "not_actionable" },
  "won't schedule": { command: "close_request", reason: "wont_schedule" },
  reopen: { command: "reopen_request", callAgainAt: DAY },
  "set a day": { command: "set_call_again", callAgainAt: DAY },
  classify: { command: "classify_legacy_closure", as: "wont_schedule" },
} as const satisfies Record<string, RequestChange>;

/** Which changes each stand takes, and where they lead. Every other pair is refused. */
const TAKES: Readonly<Record<Stand, Partial<Record<keyof typeof CHANGES, string>>>> = {
  new: {
    "no answer": "contacted",
    "last call": "closed",
    booked: "booked",
    "not actionable": "closed",
  },
  contacted: {
    "no answer": "contacted",
    "last call": "closed",
    booked: "booked",
    "not actionable": "closed",
    "won't schedule": "closed",
  },
  "contacted without a day": {
    "no answer": "contacted",
    "last call": "closed",
    booked: "booked",
    "not actionable": "closed",
    "won't schedule": "closed",
    "set a day": "contacted",
  },
  booked: { "won't schedule": "closed", reopen: "contacted" },
  closed: { reopen: "contacted" },
  "closed before reasons": { classify: "closed" },
};

const RECORD: RequestRecord = {
  version: 1,
  work: NEW_WORK,
  decisions: [],
  earlierCalls: [],
  notes: [],
  receivedAt: "2027-03-01T14:00:00.000Z",
  origin: "website",
  locale: "es",
  location: "any",
  preferredTime: "any",
  requesterId: randomUUID(),
  answersId: randomUUID(),
  patientId: null,
  appointmentId: null,
  activity: null,
  heldAt: null,
  link: null,
};
const BY = { id: randomUUID() };

function decided(record: RequestRecord, change: RequestChange, at: string): RequestRecord {
  const applied = workAfter(record, change, at);
  assert.ok("work" in applied, `${change.command} was refused`);
  const undoes = change.command === "undo_latest_transition" ? change.decisionId : undefined;
  return withDecision(record, { ...applied, command: change.command, undoes, by: BY, at });
}
const undo = (record: RequestRecord): RequestChange => ({
  command: "undo_latest_transition",
  decisionId: record.decisions.at(-1)?.id ?? "",
});
const refusal = (record: RequestRecord, change: RequestChange, at: string) => {
  const applied = workAfter(record, change, at);
  return "refuse" in applied ? applied.refuse : null;
};

void describe("what a request takes", () => {
  for (const stand of Object.keys(STANDS).filter((name): name is Stand => name in STANDS)) {
    void it(`while it is ${stand}`, () => {
      const work = STANDS[stand];
      assert.ok(isWhole(work));
      const led = Object.entries(CHANGES).flatMap(([name, change]) => {
        const applied = workAfter({ work, version: 1, decisions: [] }, change, AT);
        if ("refuse" in applied) return [];
        assert.ok(isWhole(applied.work), `${name} left a request that does not hold together`);
        return [[name, applied.work.state]];
      });
      assert.deepEqual(Object.fromEntries(led), TAKES[stand]);
    });
  }

  void it("never a call-again day that can no longer be chosen", () => {
    for (const change of [CHANGES["no answer"], CHANGES.reopen, CHANGES["set a day"]]) {
      for (const work of Object.values(STANDS)) {
        const standing = { work, version: 1, decisions: [] };
        assert.ok("refuse" in workAfter(standing, { ...change, callAgainAt: null }, AT));
      }
    }
  });

  void it("covers every command there is", () => {
    const covered = new Set<string>(Object.values(CHANGES).map(({ command }) => command));
    covered.add("undo_latest_transition");
    assert.deepEqual([...covered].toSorted(), [...WORKFLOW_COMMAND_KINDS].toSorted());
  });
});

void describe("Undo", () => {
  void it("puts back exactly what the last decision found, once", () => {
    const called = decided(RECORD, CHANGES["no answer"], AT);
    const closed = decided(called, CHANGES["last call"], later(5));
    const undone = decided(closed, undo(closed), later(20));
    assert.deepEqual(undone.work, called.work);
    assert.equal(undone.version, 4);
    assert.equal(undone.decisions.at(-1)?.undoes, closed.decisions.at(-1)?.id);
    assert.equal(refusal(undone, undo(undone), later(21)), "undo_unavailable");
  });

  void it("ends fifteen minutes after the decision", () => {
    const closed = decided(RECORD, CHANGES["last call"], AT);
    assert.equal(refusal(closed, undo(closed), later(15)), null);
    const late = new Date(Date.parse(later(15)) + 1).toISOString();
    assert.equal(refusal(closed, undo(closed), late), "undo_unavailable");
  });

  void it("is only for the newest decision, and only while nothing followed it", () => {
    const called = decided(RECORD, CHANGES["no answer"], AT);
    const closed = decided(called, CHANGES["last call"], AT);
    assert.equal(refusal(closed, undo(called), AT), "undo_unavailable");
    assert.equal(
      refusal({ ...closed, version: closed.version + 1 }, undo(closed), AT),
      "undo_unavailable",
    );
    const old: RequestRecord = { ...RECORD, work: STANDS["closed before reasons"] };
    const classified = decided(old, CHANGES.classify, AT);
    assert.equal(classified.decisions.at(-1)?.provenance, "legacy_review");
    assert.equal(refusal(classified, undo(classified), AT), "undo_unavailable");
  });
});

void describe("a request kept as a Task", () => {
  const stored = (record: RequestRecord) => {
    const task = toTask(record);
    return { ...task, id: randomUUID(), meta: { versionId: "1", lastUpdated: AT } };
  };

  void it("reads back as it was written, whatever its state", () => {
    for (const work of Object.values(STANDS)) {
      const called = decided(RECORD, CHANGES["no answer"], AT);
      const noted = withNote(called, { text: "Fictional note", by: BY, at: AT });
      const record: RequestRecord = {
        ...noted,
        work,
        patientId: randomUUID(),
        appointmentId: work.state === "booked" ? randomUUID() : null,
        heldAt: DAY,
      };
      const { id: _id, task: _task, ...read } = fromTask(stored(record));
      assert.deepEqual(read, record);
    }
  });

  void it("keeps what the portal does not know about", () => {
    const foreign = { url: "https://example.test/other-system", valueString: "kept" };
    const current = {
      ...stored(RECORD),
      extension: [...(toTask(RECORD).extension ?? []), foreign],
    };
    const next = toTask(decided(RECORD, CHANGES["last call"], AT), current);
    assert.deepEqual(
      next.extension?.filter(({ url }) => url === foreign.url),
      [foreign],
    );
    assert.equal(next.status, "completed");
  });

  void it("is never read by guessing", () => {
    const task = stored(RECORD);
    const { businessStatus: _state, ...without } = task;
    assert.throws(() => fromTask(without), MedplumFailure);
    assert.throws(() => fromTask({ ...task, extension: [] }), MedplumFailure);
  });
});
