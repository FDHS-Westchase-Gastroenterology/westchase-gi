import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { badRequest, forbidden, preconditionFailed, serverError } from "@medplum/core";

import { MedplumConnection } from "@/platform/medplum/connection";
import { MedplumFailure } from "@/platform/medplum/failure";
import type { Patient, Resource, Slot, Stored } from "@/platform/medplum/fhir";
import { FhirReader, literal, paginateBefore, toForm, token } from "@/platform/medplum/search";
import { MAX_UPDATES, Transaction, TransactionTooLarge } from "@/platform/medplum/transaction";

/* The two ways the app talks to Medplum, against a server that says whatever a test wants: what
   is sent, and which answers are not believed. */

const BASE = "http://medplum.example.test/";
const meta = { versionId: "7", lastUpdated: "2027-01-04T15:00:00.000Z" };
const patient = (id: string): Stored<Patient> => ({ resourceType: "Patient", id, meta });
const slot: Stored<Slot> = {
  resourceType: "Slot",
  id: "slot",
  meta,
  schedule: { reference: "Schedule/one" },
  status: "busy",
  start: "2027-01-06T14:00:00.000Z",
  end: "2027-01-06T14:30:00.000Z",
};

interface Sent {
  readonly url: string;
  readonly body: string;
}

/** A connection whose every call gets the next of these answers, and what was sent over it. */
function scripted(...answers: readonly (() => Response)[]) {
  const sent: Sent[] = [];
  let next = 0;
  const connection = new MedplumConnection({
    baseUrl: BASE,
    accessToken: "fictional",
    send: async (input, init) => {
      const request = new Request(input, init);
      const answer = answers.at(next);
      next += 1;
      sent.push({ url: request.url, body: await request.text() });
      if (answer === undefined) throw new TypeError("fetch failed");
      return answer();
    },
  });
  return { connection, sent };
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const applied = (...entries: readonly { status: string; resource?: Resource }[]) => ({
  resourceType: "Bundle",
  type: "transaction-response",
  entry: entries.map(({ status, resource }) => ({ response: { status }, resource })),
});
const failsAs = (kind: MedplumFailure["kind"]) => (error: unknown) =>
  error instanceof MedplumFailure && error.kind === kind;

void describe("a transaction", () => {
  void it("names the version every change was decided from, and marks what it writes", () => {
    const tx = new Transaction("a-change");
    const created = tx.create({ resourceType: "Patient", active: true });
    tx.update(patient("one"), { ...patient("one"), active: false });
    tx.release(slot);
    const [creation, update, deletion] = tx.bundle().entry ?? [];
    assert.equal(creation.fullUrl, created);
    assert.equal(creation.request?.ifMatch, undefined);
    assert.equal(update.request?.ifMatch, 'W/"7"');
    assert.equal(update.resource?.meta, undefined, "the server keeps its own metadata");
    assert.deepEqual(deletion.request, {
      method: "DELETE",
      url: "Slot/slot",
      ifMatch: 'W/"7"',
    });
    for (const { resource } of [creation, update]) {
      assert.match(JSON.stringify(resource), /"valueString":"a-change"/u);
    }
  });

  void it("writes each record once and never rewrites evidence", () => {
    const tx = new Transaction();
    tx.update(patient("one"), patient("one"));
    assert.throws(() => {
      tx.update(patient("one"), patient("one"));
    }, /once/u);
    const event = {
      resourceType: "AuditEvent",
      id: "event",
      meta,
      type: { code: "business" },
      recorded: meta.lastUpdated,
      agent: [{ requestor: true }],
      source: { observer: { display: "portal" } },
    } as const;
    assert.throws(() => {
      tx.update({ ...event, agent: [...event.agent] }, { ...event, agent: [...event.agent] });
    }, /never rewritten/u);
  });

  void it("is refused before it is sent when the server would refuse its size", async () => {
    const { connection, sent } = scripted();
    const tx = new Transaction();
    for (let index = 0; index <= MAX_UPDATES; index += 1) {
      tx.update(patient(`p${index}`), patient(`p${index}`));
    }
    await assert.rejects(tx.commit(connection), TransactionTooLarge);
    assert.deepEqual(sent, []);
  });

  void it("is sent once, whatever becomes of it", async () => {
    const cases = [
      [() => json(preconditionFailed, 412), "precondition"],
      [() => json(badRequest("no"), 400), "refused"],
      [() => json(forbidden, 403), "refused"],
      [() => json(serverError(new Error("no")), 500), "ambiguous"],
      // The load balancer's own words, while the server may still be at work.
      [() => new Response("<h1>502 Bad Gateway</h1>", { status: 502 }), "ambiguous"],
      [() => json({}, 503), "ambiguous"],
      [() => new Response("<h1>403 Forbidden</h1>", { status: 403 }), "ambiguous"],
      [undefined, "ambiguous"],
    ] as const;
    await Promise.all(
      cases.map(async ([answer, kind]) => {
        const { connection, sent } = scripted(...(answer === undefined ? [] : [answer]));
        const tx = new Transaction();
        tx.create({ resourceType: "Patient" });
        await assert.rejects(tx.commit(connection), failsAs(kind));
        assert.equal(sent.length, 1);
        assert.equal(sent[0].url, `${BASE}fhir/R4`);
      }),
    );
  });

  void it("believes an answer only when it accounts for every entry", async () => {
    const outcomeOf = async (body: unknown) => {
      const { connection } = scripted(() => json(body));
      const tx = new Transaction();
      const one = tx.create({ resourceType: "Patient" });
      tx.create({ resourceType: "Patient" });
      return { one, committed: await tx.commit(connection) };
    };
    const good = { status: "201", resource: patient("one") };
    const { one, committed } = await outcomeOf(applied(good, good));
    assert.deepEqual(committed.get(one), {
      resourceType: "Patient",
      id: "one",
      versionId: "7",
    });
    await assert.rejects(outcomeOf(applied(good)), failsAs("ambiguous"));
    await assert.rejects(outcomeOf(applied(good, { status: "201" })), failsAs("ambiguous"));
    await assert.rejects(
      outcomeOf(applied(good, { status: "201", resource: slot })),
      failsAs("ambiguous"),
    );
    // Half of it was applied: the server has no transactions.
    await assert.rejects(outcomeOf(applied(good, { status: "412" })), failsAs("integrity"));
  });
});

const page = (resources: readonly Resource[], next?: string) => ({
  resourceType: "Bundle",
  type: "searchset",
  entry: resources.map((resource) => ({ resource, search: { mode: "match" } })),
  ...(next === undefined ? {} : { link: [{ relation: "next", url: next }] }),
});

void describe("a search", () => {
  void it("keeps what is searched for out of the URL", async () => {
    const { connection, sent } = scripted(() => json(page([])));
    await new FhirReader(connection).all("Patient", { "name:contains": literal("O'Hara, Pat|$") });
    assert.equal(sent[0].url, `${BASE}fhir/R4/Patient/_search`);
    assert.equal(
      new URLSearchParams(sent[0].body).get("name:contains"),
      String.raw`O'Hara\, Pat\|\$`,
    );
  });

  void it("repeats a parameter that has to match twice, and escapes a code", () => {
    assert.equal(toForm({ date: ["ge2027", "lt2028"] }).toString(), "date=ge2027&date=lt2028");
    assert.equal(token("urn:x", "a|b"), String.raw`urn:x|a\|b`);
  });

  void it("reads every page, and follows no address the server names", async () => {
    const { connection, sent } = scripted(
      () => json(page([patient("one")], "https://elsewhere.example.test/x?_cursor=abc")),
      () => json(page([patient("one"), patient("two")])),
    );
    const { matches } = await new FhirReader(connection).all("Patient");
    assert.deepEqual(
      matches.map(({ id }) => id),
      ["one", "two"],
    );
    assert.equal(sent[1].url, `${BASE}fhir/R4/Patient/_search`);
    assert.equal(new URLSearchParams(sent[1].body).get("_cursor"), "abc");
  });

  void it("never passes part of an answer off as all of it", async () => {
    const warning = {
      ...page([patient("one")]),
      entry: [{ resource: { resourceType: "OperationOutcome" }, search: { mode: "outcome" } }],
    };
    const answers = [
      () => json(warning),
      () => json(page([slot])),
      () => json(page([{ resourceType: "Patient" }])),
      () => json(page([patient("one")], "https://elsewhere.example.test/x")),
      () => json({ resourceType: "Patient" }),
    ];
    await Promise.all(
      answers.map(async (answer) => {
        const { connection } = scripted(answer);
        await assert.rejects(new FhirReader(connection).all("Patient"), failsAs("unavailable"));
      }),
    );
  });

  void it("batches search values, forwards extra parameters, and deduplicates cross-batch matches", async () => {
    const empty = scripted();
    assert.deepEqual(await new FhirReader(empty.connection).batched("Patient", [], "_id"), []);
    assert.deepEqual(empty.sent, []);

    const { connection, sent } = scripted(
      () => json(page([patient("p1"), patient("shared")])),
      () => json(page([patient("shared"), patient("p2")])),
      () => json(page([patient("p3")])),
    );
    const found = await new FhirReader(connection).batched(
      "Patient",
      ["a", "b", "a", "c", "d", "e"],
      "identifier",
      { active: "true" },
      2,
    );
    assert.equal(sent.length, 3);
    assert.deepEqual(
      sent.map(({ body }) => [
        new URLSearchParams(body).get("identifier"),
        new URLSearchParams(body).get("active"),
      ]),
      [
        ["a,b", "true"],
        ["c,d", "true"],
        ["e", "true"],
      ],
    );
    assert.deepEqual(
      found.map(({ id }) => id),
      ["p1", "shared", "p2", "p3"],
    );
  });

  void it("slices newest-first lists after a cursor and handles boundaries", () => {
    const list = ["v4", "v3", "v2", "v1"];
    const key = (v: string) => v;
    assert.equal(paginateBefore(list, key, "unknown", 2), null);
    assert.deepEqual(paginateBefore(list, key, null, 4), { items: list, total: 4, next: null });
    assert.deepEqual(paginateBefore(list, key, "v1", 2), { items: [], total: 4, next: null });
    assert.deepEqual(paginateBefore([], key, null, 2), { items: [], total: 0, next: null });
    assert.equal(paginateBefore([], key, "v1", 2), null);
  });
});
