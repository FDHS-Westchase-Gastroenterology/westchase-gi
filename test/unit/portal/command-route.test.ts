import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { z } from "zod";

import { POST as billing } from "@/app/api/admin/billing/route";
import { POST as clinical } from "@/app/api/admin/clinical/route";
import { GET as readPatientRoute } from "@/app/api/admin/patients/[id]/route";
import { POST as patients } from "@/app/api/admin/patients/route";
import { POST as patientSearch } from "@/app/api/admin/patients/search/route";
import { POST as requestWorklist } from "@/app/api/admin/request-worklist/route";
import { POST as scheduling } from "@/app/api/admin/scheduling/route";
import { PortalAuthorizationError } from "@/lib/portal/auth/auth";
import type { requireRole } from "@/lib/portal/auth/auth";
import { billingFailureStatus } from "@/lib/portal/billing/http";
import { clinicalFailureStatus } from "@/lib/portal/clinical/http";
import {
  createPortalCommandRoute,
  portalErrorResponse,
} from "@/lib/portal/infrastructure/command-route";
import { COMMON_FAILURE_STATUSES } from "@/lib/portal/infrastructure/failure-status";
import { patientFailureStatus } from "@/lib/portal/patients/http";
import { worklistFailureStatus } from "@/lib/portal/requests/worklist/http";
import { schedulingFailureStatus } from "@/lib/portal/scheduling/http";

const ORIGIN = "https://portal.example.test";
const URL_UNDER_TEST = `${ORIGIN}/api/admin/thing`;
const STAFF: Awaited<ReturnType<typeof requireRole>> = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "desk@mock.com",
  displayName: "Front Desk",
  role: "staff",
  onboardedAt: "2026-01-01T00:00:00Z",
  tours: [],
  pendingTour: null,
};

const FAILURES = {
  invalid_command: 400,
  forbidden: 403,
  not_found: 404,
  stale_version: 409,
  unavailable: 503,
} as const;
type Failure = keyof typeof FAILURES;
type Outcome = { ok: true; echo: string } | { ok: false; code: Failure };

function post(body: string, headers: Readonly<Record<string, string>> = {}): Request {
  return new Request(URL_UNDER_TEST, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body,
  });
}

function route({
  outcome,
  authorize = async () => Promise.resolve(STAFF),
  maxBytes,
  invalidCode = "invalid_command",
}: Readonly<{
  outcome?: () => Outcome;
  authorize?: typeof requireRole;
  maxBytes?: number;
  invalidCode?: "invalid_command" | "invalid_query";
}> = {}) {
  const calls: { actorId: string; input: { word: string } }[] = [];
  const handler = createPortalCommandRoute(
    {
      role: "staff",
      schema: z.strictObject({ word: z.string() }),
      execute: async (_db, actorId, input) => {
        calls.push({ actorId, input });
        return Promise.resolve<Outcome>(outcome?.() ?? { ok: true, echo: input.word });
      },
      statusForCode: (code: Failure) => FAILURES[code],
      maxBytes,
      invalidCode,
    },
    authorize,
  );
  return { handler, calls };
}

async function assertAnswer(
  response: Response,
  status: number,
  body: Readonly<Record<string, string | boolean>>,
) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), body);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
}

before(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:1";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-placeholder";
});

void describe("createPortalCommandRoute", () => {
  void it("answers the service's success whole, for the signed-in staff member", async () => {
    const { handler, calls } = route();
    await assertAnswer(await handler(post('{"word":"hi"}')), 200, { ok: true, echo: "hi" });
    assert.deepEqual(calls, [{ actorId: STAFF.id, input: { word: "hi" } }]);
  });

  void it("refuses another origin, or none, before it reads the session", async () => {
    let asked = false;
    const { handler, calls } = route({
      authorize: async () => {
        asked = true;
        return Promise.resolve(STAFF);
      },
    });
    const none = new Request(URL_UNDER_TEST, { method: "POST", body: "{}" });
    for (const request of [post("{}", { origin: "https://evil.example.test" }), none])
      await assertAnswer(await handler(request), 403, { ok: false, code: "forbidden" });
    assert.equal(asked, false);
    assert.equal(calls.length, 0);
  });

  void it("asks for the role without a redirect, and answers 401 and 403", async () => {
    for (const [status, code] of [
      [401, "unauthorized"],
      [403, "forbidden"],
    ] as const) {
      const { handler, calls } = route({
        authorize: async (role, options) => {
          assert.equal(role, "staff");
          assert.deepEqual(options, { unauthenticated: "throw" });
          return Promise.reject(new PortalAuthorizationError(status));
        },
      });
      await assertAnswer(await handler(post('{"word":"hi"}')), status, { ok: false, code });
      assert.equal(calls.length, 0);
    }
  });

  void it("answers a bad body with the route's own code and never runs the service", async () => {
    // Built fresh each time: cancelling one half of a cloned body waits on the other half.
    const bad = () => [
      post("not json"),
      post('{"word":1}'),
      post('{"word":"hi","more":true}'),
      post('{"word":"hi"}', { "content-type": "text/plain" }),
      post(JSON.stringify({ word: "x".repeat(8192) })),
    ];
    for (const invalidCode of ["invalid_command", "invalid_query"] as const) {
      const { handler, calls } = route({ invalidCode });
      for (const request of bad())
        await assertAnswer(await handler(request), 400, { ok: false, code: invalidCode });
      assert.equal(calls.length, 0);
    }
  });

  void it("holds the body to the route's own limit", async () => {
    const body = JSON.stringify({ word: "x".repeat(9000) });
    assert.equal((await route({ maxBytes: body.length }).handler(post(body))).status, 200);
    assert.equal((await route({ maxBytes: body.length - 1 }).handler(post(body))).status, 400);
  });

  void it("answers each failure code with its status", async () => {
    for (const code of [
      "invalid_command",
      "forbidden",
      "not_found",
      "stale_version",
      "unavailable",
    ] as const) {
      const { handler } = route({ outcome: () => ({ ok: false, code }) });
      await assertAnswer(await handler(post('{"word":"hi"}')), FAILURES[code], { ok: false, code });
    }
  });

  void it("answers an unexpected error 503 and says nothing about it", async () => {
    const failing = route({
      outcome: () => {
        throw new Error("secret detail");
      },
    });
    const unavailable = { ok: false, code: "unavailable" };
    await assertAnswer(await failing.handler(post('{"word":"hi"}')), 503, unavailable);
    await assertAnswer(portalErrorResponse(null), 503, unavailable);
  });
});

void describe("the /api/admin routes", () => {
  const posts = { billing, clinical, patients, patientSearch, requestWorklist, scheduling };
  for (const [name, handler] of Object.entries(posts)) {
    void it(`${name} refuses another origin`, async () => {
      const request = post("{}", { origin: "https://evil.example.test" });
      await assertAnswer(await handler(request), 403, { ok: false, code: "forbidden" });
    });
    // Outside a Next request there are no cookies to read, so the caller counts as signed out.
    void it(`${name} refuses a caller without a session`, async () => {
      await assertAnswer(await handler(post("{}")), 401, { ok: false, code: "unauthorized" });
    });
  }

  void it("patients/[id] refuses a caller without a session", async () => {
    const context = { params: Promise.resolve({ id: STAFF.id }) };
    await assertAnswer(await readPatientRoute(new Request(URL_UNDER_TEST), context), 401, {
      ok: false,
      code: "unauthorized",
    });
  });
});

void describe("failure statuses", () => {
  void it("keeps the shared codes on the same status in every feature", () => {
    assert.deepEqual(COMMON_FAILURE_STATUSES, {
      invalid_command: 400,
      invalid_query: 400,
      unauthorized: 401,
      forbidden: 403,
      not_found: 404,
      patient_not_found: 404,
      stale_version: 409,
      idempotency_conflict: 409,
      unavailable: 503,
    });
    for (const code of ["unauthorized", "forbidden", "unavailable"] as const) {
      const expected = COMMON_FAILURE_STATUSES[code];
      assert.deepEqual(
        [
          billingFailureStatus(code),
          clinicalFailureStatus(code),
          patientFailureStatus(code),
          schedulingFailureStatus(code),
          worklistFailureStatus(code),
        ],
        Array.from({ length: 5 }, () => expected),
      );
    }
  });

  void it("keeps each feature's own codes", () => {
    assert.equal(billingFailureStatus("entry_not_found"), 404);
    assert.equal(billingFailureStatus("refund_exceeds_payment"), 409);
    assert.equal(clinicalFailureStatus("signing_not_enabled"), 403);
    assert.equal(clinicalFailureStatus("empty_note"), 400);
    assert.equal(patientFailureStatus("request_not_found"), 404);
    assert.equal(schedulingFailureStatus("outside_office_hours"), 400);
    assert.equal(schedulingFailureStatus("time_unavailable"), 409);
    assert.equal(worklistFailureStatus("invalid_query"), 400);
  });
});
