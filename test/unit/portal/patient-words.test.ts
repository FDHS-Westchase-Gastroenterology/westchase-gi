import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { inspect } from "node:util";

import { readActivity } from "@/domains/activity/server/activity";
import { deliver } from "@/domains/notifications/server/deliveries";
import type { ItemTable } from "@/platform/store/table";

import type { Fault } from "../../support/medplum";
import { changes, PERSON, screens, settle, wordsIn } from "../../support/patient-words";
import { startPractice } from "../../support/practice";
import type { TestPractice } from "../../support/practice";
import { openMailbox } from "../../support/staff";

/* What a patient writes, and what staff write about them, belongs in the clinical records and
   nowhere else. These tests send words that occur nowhere else through every domain and look for
   them where they must not be: once while all goes well, and once while Medplum's errors repeat
   what they were sent, as its messages about a bad value do. */

const holdsNone = (where: string, held: unknown) => {
  const text = typeof held === "string" ? held : inspect(held, { depth: null });
  assert.deepEqual(wordsIn(text), [], `${where} held a patient's words`);
};

const isSignIn = ({ url }: Request) => url.includes("/oauth2/");
const isWrite = ({ method, url }: Request) => method !== "GET" && !url.endsWith("/_search");

/** Everything in the app's own tables. */
async function tableItems() {
  const holder: typeof globalThis & { wgiLocalTables?: Map<string, ItemTable> } = globalThis;
  const tables = [...(holder.wgiLocalTables?.values() ?? [])];
  return (await Promise.all(tables.map(async (table) => table.list("")))).flat();
}

let practice: TestPractice;
let logged: string[];

beforeEach(async () => {
  practice = await startPractice();
  logged = [];
  for (const level of ["debug", "error", "info", "log", "warn"] as const) {
    mock.method(console, level, (...words: unknown[]) => {
      logged.push(inspect(words, { depth: null }));
    });
  }
});
afterEach(() => {
  mock.restoreAll();
});

const entries = <T>(steps: Readonly<Record<string, T>>) => Object.entries(steps);

void describe("a patient's words", () => {
  void it("stay in the clinical records while all goes well", async () => {
    const urls: string[] = [];
    practice.medplum.interfere(async (request, forward) => {
      urls.push(request.url);
      return forward();
    });
    const settled = await settle(practice);
    for (const [name, change] of entries(changes(practice, settled))) {
      // Each change follows from the one before it, as over a morning.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const saved = await change();
      const worked =
        typeof saved === "boolean" ? saved : "ok" in saved ? saved.ok : saved.response.ok;
      assert.equal(worked, true, `${name}: ${inspect(saved)}`);
    }
    await Promise.all(
      entries(screens(practice, settled)).map(async ([name, read]) => {
        assert.notDeepEqual(wordsIn(inspect(await read(), { depth: null })), [], `${name} is bare`);
      }),
    );
    const mailbox = openMailbox();
    await deliver({ sendEmail: mailbox.send, portalUrl: "https://portal.example.test/admin" });
    const activity = await readActivity(
      practice.admin,
      { filters: {}, cursor: null },
      practice.reader,
    );

    assert.ok(urls.length > 0 && mailbox.messages.length > 0 && activity.ok);
    holdsNone("an address", urls.join("\n"));
    holdsNone("a log", logged.join("\n"));
    holdsNone("an email", mailbox.messages);
    holdsNone("the app's own tables", await tableItems());

    const { records } = practice.medplum;
    const [evidence, outbox, basics] = await Promise.all([
      records.all("AuditEvent"),
      records.all("Communication"),
      records.all("Basic"),
    ]);
    assert.ok(evidence.length > 0 && outbox.length > 0 && basics.length > 0);
    holdsNone("the evidence", evidence);
    holdsNone("the outbox", outbox);
    holdsNone("a receipt or another record of the portal's own", basics);
  });

  const quoting = async (request: Request) =>
    `Invalid value at ${request.url}: ${await request.clone().text()} ${PERSON.name}`;
  const refusing =
    (status: number): Fault =>
    async (request) =>
      Response.json(
        {
          resourceType: "OperationOutcome",
          issue: [
            {
              severity: "error",
              code: "invalid",
              details: { text: await quoting(request) },
              diagnostics: await quoting(request),
            },
          ],
        },
        { status },
      );
  const FAULTS: Readonly<Record<string, Fault>> = {
    "a refusal": refusing(400),
    "a server error": refusing(500),
    "a proxy's page": async (request) =>
      new Response(`<html><body>${await quoting(request)}</body></html>`, {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    "a broken connection": async (request) => {
      throw new TypeError(await quoting(request));
    },
  };

  for (const [fault, answer] of entries(FAULTS)) {
    for (const [reach, hits] of entries({ everything: () => true, "what is saved": isWrite })) {
      void it(`go nowhere when ${fault} that repeats them meets ${reach}`, async () => {
        const settled = await settle(practice);
        let met = 0;
        practice.medplum.interfere(async (request, forward) => {
          if (isSignIn(request) || !hits(request)) return forward();
          met += 1;
          return answer(request, forward);
        });
        await Promise.all(
          entries({ ...changes(practice, settled), ...screens(practice, settled) }).map(
            async ([name, step]) => {
              const outcome = await step().catch((error: unknown) => error);
              holdsNone(`${name}, answered with an error,`, outcome);
            },
          ),
        );
        practice.medplum.interfere(null);
        assert.ok(met > 0 && logged.length > 0);
        holdsNone("a log", logged.join("\n"));
        holdsNone("the app's own tables", await tableItems());
      });
    }
  }
});
