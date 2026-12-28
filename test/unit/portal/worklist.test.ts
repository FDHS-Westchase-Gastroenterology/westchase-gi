import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { fromTask, toTask } from "@/domains/requests/server/request-task";
import type { RequestRecord } from "@/domains/requests/server/request-task";
import { readRequestWorklist } from "@/domains/requests/server/worklist";
import type { WorklistQuery } from "@/domains/requests/server/worklist";
import { SYSTEM } from "@/platform/medplum/names";
import type { FhirReader } from "@/platform/medplum/search";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";
import { receiveRequest, takeRequest } from "../../support/requests";

let medplum: TestMedplum;
let robin: TestStaff;
let reader: FhirReader;

/** Makes a stored request look as if it had been received and worked at other times. */
async function rewrite(
  id: string,
  work: Partial<RequestRecord["work"]>,
  times: Partial<Pick<RequestRecord, "activity" | "receivedAt">> = {},
) {
  const task = (await medplum.records.all("Task")).find((stored) => stored.id === id);
  assert.ok(task !== undefined);
  const request = fromTask(task);
  await medplum.records.update({
    ...toTask({ ...request, ...times, work: { ...request.work, ...work } }, task),
    id,
    meta: task.meta,
  });
}

const page = async (query: WorklistQuery = {}, now = new Date()) => {
  const answer = await readRequestWorklist(robin, query, now, reader);
  assert.ok(answer.ok);
  return answer;
};
const namesOn = async (query: WorklistQuery, now?: Date) =>
  (await page(query, now)).items.map(({ name }) => name);

beforeEach(async () => {
  medplum = await startMedplum();
  [robin, reader] = await Promise.all([medplum.staff("staff"), medplum.readerAs("staff")]);
  mock.method(console, "error", () => {});
});
afterEach(() => {
  mock.restoreAll();
});

/* A weekday, a Monday, a Sunday, and both sides of each 2026 clock change in New York: when that
   practice day ends, and the business morning a silent request is measured against. */
const CLOCKS = [
  ["2026-12-24T21:00:00.000Z", "2026-12-25T05:00:00.000Z", "2026-12-23T13:00:00.000Z"],
  ["2026-12-28T05:00:00.000Z", "2026-12-29T05:00:00.000Z", "2026-12-25T13:00:00.000Z"],
  ["2026-12-27T17:00:00.000Z", "2026-12-28T05:00:00.000Z", "2026-12-25T13:00:00.000Z"],
  ["2026-03-08T06:30:00.000Z", "2026-03-09T04:00:00.000Z", "2026-03-06T13:00:00.000Z"],
  ["2026-03-08T07:30:00.000Z", "2026-03-09T04:00:00.000Z", "2026-03-06T13:00:00.000Z"],
  ["2026-03-09T12:00:01.000Z", "2026-03-10T04:00:00.000Z", "2026-03-06T13:00:00.000Z"],
  ["2026-11-01T05:30:00.000Z", "2026-11-02T05:00:00.000Z", "2026-10-30T12:00:00.000Z"],
  ["2026-11-01T06:30:00.000Z", "2026-11-02T05:00:00.000Z", "2026-10-30T12:00:00.000Z"],
  ["2026-11-02T13:00:00.000Z", "2026-11-03T05:00:00.000Z", "2026-10-30T12:00:00.000Z"],
] as const;

const justBefore = (at: string) => new Date(Date.parse(at) - 1).toISOString();

void describe("where the worklist puts a contacted request", () => {
  void it("changes over at the end of the practice day and at the last business morning", async () => {
    const ids = {
      due: await takeRequest(robin, "Due Example"),
      later: await takeRequest(robin, "Later Example"),
      silent: await takeRequest(robin, "Silent Example"),
      untouched: await takeRequest(robin, "Untouched Example"),
      worked: await takeRequest(robin, "Worked Example"),
    };
    const receivedAt = "2026-01-05T15:00:00.000Z";
    const by = { id: robin.id };
    for (const [clock, dayEnds, morning] of CLOCKS) {
      const contacted = (callAgainAt: string | null) =>
        ({ state: "contacted", callAgainAt }) as const;
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- every clock rewrites the same five requests
      await Promise.all([
        rewrite(ids.due, contacted(justBefore(dayEnds)), { receivedAt }),
        rewrite(ids.later, contacted(dayEnds), { receivedAt }),
        rewrite(ids.silent, contacted(null), {
          receivedAt,
          activity: { at: justBefore(morning), by },
        }),
        rewrite(ids.untouched, contacted(null), {
          receivedAt: justBefore(justBefore(morning)),
          activity: null,
        }),
        rewrite(ids.worked, contacted(null), { receivedAt, activity: { at: morning, by } }),
      ]);
      const { items } = await page({}, new Date(clock));
      assert.deepEqual(
        items.map(({ name, bucket }) => [name, bucket]),
        [
          ["Due Example", "follow_up"],
          ["Untouched Example", "stale"],
          ["Silent Example", "stale"],
          ["Later Example", "upcoming"],
          ["Worked Example", "upcoming"],
        ],
        clock,
      );
    }
  });
});

void describe("the paged worklist", () => {
  const NOW = new Date("2027-01-06T15:00:00.000Z");
  const day = (date: number) => `2027-01-0${date}T14:00:00.000Z`;
  /** One request of every kind. */
  const ORDER = [
    "New First",
    "New Second",
    "Overdue Longest",
    "Overdue Since",
    "Silent Example",
    "Upcoming Example",
    "Scheduled Last",
    "Scheduled Before",
    "Closed Example",
  ];

  beforeEach(async () => {
    const place = async (
      name: string,
      receivedAt: string,
      work: Partial<RequestRecord["work"]> = {},
    ) => {
      const id = await takeRequest(robin, name);
      await rewrite(id, work, { receivedAt, activity: { at: receivedAt, by: { id: robin.id } } });
    };
    const booked = { state: "booked", bookingConfirmedAt: day(5), appointmentAt: day(9) } as const;
    await Promise.all([
      place("Scheduled Before", day(1), booked),
      place("Upcoming Example", day(4), { state: "contacted", callAgainAt: day(8) }),
      place("New Second", day(5)),
      place("Overdue Since", day(1), { state: "contacted", callAgainAt: day(5) }),
      place("Closed Example", day(2), {
        state: "closed",
        closedAt: day(3),
        closureReason: "not_actionable",
      }),
      place("New First", day(3)),
      place("Silent Example", day(2), { state: "contacted", callAgainAt: null }),
      place("Overdue Longest", day(2), { state: "contacted", callAgainAt: day(4) }),
      place("Scheduled Last", day(2), booked),
    ]);
  });

  void it("orders every status by attention, and says who worked a request last", async () => {
    const answer = await page({}, NOW);
    assert.deepEqual(
      answer.items.map(({ name }) => name),
      ORDER,
    );
    assert.deepEqual(answer.counts, { new: 2, contacted: 4, scheduled: 2, closed: 1 });
    assert.equal(answer.total, 9);
    assert.equal(answer.nextOffset, null);
    const [first] = answer.items;
    assert.deepEqual([first.lastActivityAt, first.lastActivityBy], [day(3), robin.email]);
  });

  void it("filters before it pages, while the counts keep every status", async () => {
    const scheduled = await page({ statuses: ["scheduled"] }, NOW);
    assert.deepEqual(
      scheduled.items.map(({ name }) => name),
      ["Scheduled Last", "Scheduled Before"],
    );
    assert.equal(scheduled.total, 2);
    assert.deepEqual(scheduled.counts, { new: 2, contacted: 4, scheduled: 2, closed: 1 });

    assert.deepEqual(await namesOn({ buckets: ["stale", "upcoming"] }, NOW), [
      "Silent Example",
      "Upcoming Example",
    ]);
    // Received from the first moment on, and up to but not at the last.
    const received = await page({ receivedFrom: day(3), receivedTo: day(5) }, NOW);
    assert.deepEqual(
      received.items.map(({ name }) => name),
      ["New First", "Upcoming Example"],
    );
    assert.deepEqual(received.counts, { new: 1, contacted: 1, scheduled: 0, closed: 0 });
    assert.equal((await page({ location: "lutz" }, NOW)).total, 0);
    assert.equal((await page({ location: "tampa" }, NOW)).total, 9);
  });

  void it("joins small pages and neighbors into the order of one large page", async () => {
    const whole = (await page({}, NOW)).items.map(({ id }) => id);
    const [first, second, third] = await Promise.all(
      [0, 4, 8].map(async (offset) => page({ offset, limit: 4 }, NOW)),
    );
    assert.deepEqual([first.nextOffset, second.nextOffset, third.nextOffset], [4, 8, null]);
    assert.deepEqual(
      [first, second, third].flatMap(({ items }) => items.map(({ id }) => id)),
      whole,
    );
    assert.deepEqual((await page({ offset: 50 }, NOW)).items, []);

    const places = await Promise.all(
      whole.map(async (neighborOf) => (await page({ neighborOf }, NOW)).neighbors),
    );
    assert.deepEqual(
      places,
      whole.map((_id, index) => ({
        prevId: index === 0 ? null : whole[index - 1],
        nextId: whole.at(index + 1) ?? null,
        position: index + 1,
      })),
    );
    const outside = await page({ neighborOf: whole[0], statuses: ["closed"] }, NOW);
    assert.deepEqual(outside.neighbors, { prevId: null, nextId: null, position: null });
  });
});

void describe("searching the worklist", () => {
  void it("matches part of a name, a phone number or an address exactly as written", async () => {
    const people = [
      ["Percent % Example", "813-555-0151", "percent@mock.com"],
      ["Under_score Example", "813-555-0152", "under_score@mock.com"],
      ["Ñandú Example", "813-555-0153", "bird@mock.com"],
    ];
    for (const [name, phone, email] of people) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- the helper finds the request it added by what was there before
      await receiveRequest(medplum, { name, phone, email });
    }
    assert.deepEqual(await namesOn({ query: "%" }), ["Percent % Example"]);
    assert.deepEqual(await namesOn({ query: "_" }), ["Under_score Example"]);
    assert.deepEqual(await namesOn({ query: "ÑANDÚ" }), ["Ñandú Example"]);
    assert.deepEqual(await namesOn({ query: "0152" }), ["Under_score Example"]);
    assert.deepEqual(await namesOn({ query: "BIRD@" }), ["Ñandú Example"]);
    assert.equal((await page({ query: "example" })).total, 3);
    const nobody = await page({ query: "nobody" });
    assert.deepEqual(
      [nobody.total, nobody.counts],
      [0, { new: 0, contacted: 0, scheduled: 0, closed: 0 }],
    );
  });

  void it("refuses a query it cannot answer exactly", async () => {
    const refused: readonly WorklistQuery[] = [
      { limit: 5001 },
      { limit: 0 },
      { offset: -1 },
      { offset: 0.5 },
      { query: " example" },
      { query: "x".repeat(101) },
      { statuses: [] },
      { buckets: [] },
      { receivedFrom: "2027-01-05T00:00:00Z", receivedTo: "2027-01-05T00:00:00Z" },
      { receivedFrom: "yesterday" },
    ];
    const answers = await Promise.all(
      refused.map(async (query) => readRequestWorklist(robin, query, new Date(), reader)),
    );
    assert.deepEqual(
      answers,
      refused.map(() => ({ ok: false, code: "invalid_query" })),
    );
  });

  void it("shows no part of a list it could not read, or could not account for", async () => {
    await takeRequest(robin);
    await page();
    const events = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|access` });
    assert.equal(events.at(0)?.subtype?.at(0)?.code, "requests.list");
    medplum.interfere(async (request, forward) =>
      (await request.clone().text()).includes("requests.list")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 500 })
        : forward(),
    );
    assert.deepEqual(await readRequestWorklist(robin, {}, new Date(), reader), {
      ok: false,
      code: "unavailable",
    });
  });
});
