import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { z } from "zod";

import { processIntake } from "@/lib/portal/requests/intake/intake";
import { deliveryTroubleFilter } from "@/lib/portal/requests/intake/intake-notification";

const DATA_API = "https://data.example.test";
const DESK_EMAIL = "desk@mock.com";
const PATIENT = {
  name: "Maria Delgado",
  phone: "813-555-0142",
  email: "maria.delgado@mock.com",
  location: "tampa",
  time: "morning",
  message: "Fictional reason for the visit",
  locale: "en",
  sourcePath: "/en/appointment",
};
const ENVIRONMENT = {
  NEXT_PUBLIC_SUPABASE_URL: DATA_API,
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  PORTAL_BASE_URL: "https://portal.example.test",
  RESEND_API_KEY: "re_test",
};

type Provider = "accepts" | "fails" | "unreachable";

interface OutboxRow {
  readonly id: string;
  readonly requestId: string;
  status: string;
}

const outboxUpdateSchema = z.object({ status: z.string() });

/** The database and the email provider as `processIntake` reaches them, with every call in order. */
function outsideWorld({
  provider = "accepts",
  commits = true,
}: Readonly<{ provider?: Provider; commits?: boolean }> = {}) {
  const steps: string[] = [];
  const emailKeys: string[] = [];
  const outbox: OutboxRow[] = [];

  function email(headers: Headers): Response {
    steps.push("email");
    emailKeys.push(headers.get("idempotency-key") ?? "");
    if (provider === "unreachable") throw new TypeError(`cannot reach ${PATIENT.email}`);
    return provider === "accepts"
      ? Response.json({ id: "message-1" })
      : Response.json({ name: "internal_server_error", message: "no" }, { status: 500 });
  }

  function outboxAnswer(method: string, query: URLSearchParams, body: string): Response {
    if (method === "PATCH") {
      steps.push("outbox update");
      const row = outbox.find((item) => query.get("id") === `eq.${item.id}`);
      if (row !== undefined && query.get("status") === `eq.${row.status}`) {
        row.status = outboxUpdateSchema.parse(JSON.parse(body)).status;
      }
      return new Response(null, { status: 204 });
    }
    steps.push("outbox read");
    return Response.json(
      outbox
        .filter(
          (row) =>
            query.get("request_id") === `eq.${row.requestId}` &&
            query.get("status") === `eq.${row.status}`,
        )
        .map(({ id }) => ({ id, notification_recipients: { id: "desk", email: DESK_EMAIL } })),
    );
  }

  function answer(url: URL, method: string, headers: Headers, body: string): Response {
    if (url.origin !== DATA_API) return email(headers);
    switch (url.pathname) {
      case "/rest/v1/rpc/portal_check_intake_rate_limit":
        return Response.json(true);
      case "/rest/v1/rpc/portal_create_request_with_outbox": {
        steps.push("commit");
        if (!commits) return Response.json({ code: "57014", message: "no" }, { status: 500 });
        const requestId = randomUUID();
        outbox.push({ id: randomUUID(), requestId, status: "pending" });
        return Response.json(requestId);
      }
      case "/rest/v1/notification_outbox":
        return outboxAnswer(method, url.searchParams, body);
      case "/rest/v1/request_events": {
        const receipt = body.includes('"receipt"');
        steps.push(receipt ? "receipt" : "evidence");
        return receipt
          ? Response.json({ id: randomUUID() }, { status: 201 })
          : new Response(null, { status: 201 });
      }
      default:
        throw new Error(`Unexpected call to ${url.pathname}`);
    }
  }

  mock.method(
    globalThis,
    "fetch",
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : input);
      const body = z.string().optional().parse(init?.body) ?? "";
      return Promise.resolve().then(() =>
        answer(url, init?.method ?? "GET", new Headers(init?.headers), body),
      );
    },
  );

  return { steps, emailKeys, outbox };
}

/** Holds deferred work the way `after()` does, until the test says the reply has gone out. */
function heldWork() {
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

const savedEnvironment = new Map<string, string | undefined>();
let logged: string[] = [];

void describe("processIntake", () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENVIRONMENT)) {
      savedEnvironment.set(name, process.env[name]);
      process.env[name] = value;
    }
    logged = [];
    mock.method(console, "error", (...parts: readonly unknown[]) => {
      logged.push(JSON.stringify(parts));
    });
  });

  afterEach(() => {
    mock.restoreAll();
    for (const [name, value] of savedEnvironment) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    for (const detail of [PATIENT.name, PATIENT.phone, PATIENT.email, PATIENT.message]) {
      assert.ok(!logged.join("\n").includes(detail), "a log line carried a patient detail");
    }
  });

  void it("commits, issues the receipt, and replies before any email goes out", async () => {
    const world = outsideWorld();
    const work = heldWork();

    const result = await processIntake(PATIENT, new Headers(), true, work.defer);
    assert.equal(result.status, 201);
    assert.match(result.receiptToken ?? "", /^\S+\.\S+$/);
    assert.deepEqual(world.steps, ["commit", "receipt"]);
    assert.equal(world.outbox[0]?.status, "pending");

    await work.run();
    assert.deepEqual(world.steps.slice(2), ["outbox read", "email", "evidence", "outbox update"]);
    assert.equal(world.outbox[0]?.status, "delivered");
  });

  void it("schedules nothing and reports no success when the commit fails", async () => {
    outsideWorld({ commits: false });
    const work = heldWork();

    const result = await processIntake(PATIENT, new Headers(), true, work.defer);
    assert.deepEqual(result.response, { ok: false, code: "unavailable" });
    assert.equal(result.status, 503);
    assert.equal(result.receiptToken, undefined);
    assert.equal(work.tasks.length, 0);
  });

  for (const provider of ["fails", "unreachable"] as const) {
    void it(`records a failed send when the provider ${provider === "fails" ? "answers 500" : "cannot be reached"}`, async () => {
      const world = outsideWorld({ provider });
      const work = heldWork();

      assert.equal((await processIntake(PATIENT, new Headers(), false, work.defer)).status, 201);
      await work.run();
      assert.equal(world.outbox[0]?.status, "failed");
      assert.ok(world.steps.includes("evidence"));
      assert.ok(logged.length > 0);
    });
  }

  void it("keeps an error in the deferred work out of the reply and out of Next's log", async () => {
    outsideWorld();
    const work = heldWork();
    assert.equal((await processIntake(PATIENT, new Headers(), false, work.defer)).status, 201);

    // Failed calls come back as values, so break the delivery timestamp to make the work throw.
    mock.method(Date.prototype, "toISOString", () => {
      throw new Error(PATIENT.name);
    });
    await assert.doesNotReject(work.run());
    assert.match(logged.join("\n"), /notification fan-out failed/);
  });

  void it("still accepts the request when the work cannot be scheduled", async () => {
    const world = outsideWorld();
    const result = await processIntake(PATIENT, new Headers(), false, () => {
      throw new Error("outside a request scope");
    });
    assert.equal(result.status, 201);
    assert.equal(world.outbox[0]?.status, "pending");
    assert.match(logged.join("\n"), /notification scheduling failed/);
  });

  void it("sends one email per request however often its work runs", async () => {
    const world = outsideWorld();
    const work = heldWork();
    const [first, second] = await Promise.all([
      processIntake(PATIENT, new Headers(), false, work.defer),
      processIntake(PATIENT, new Headers(), false, work.defer),
    ]);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);

    await work.run();
    await work.run();
    assert.equal(world.emailKeys.length, 2);
    assert.equal(new Set(world.emailKeys).size, 2);
  });
});

void describe("deliveryTroubleFilter", () => {
  void it("counts failed sends at once and pending ones after five minutes", () => {
    assert.equal(
      deliveryTroubleFilter(new Date("2026-12-24T15:05:00Z")),
      "status.in.(failed,retry_pending,exhausted)," +
        "and(status.eq.pending,created_at.lt.2026-12-24T15:00:00.000Z)",
    );
  });
});
