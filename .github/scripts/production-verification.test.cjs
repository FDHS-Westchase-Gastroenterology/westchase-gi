"use strict";

/* oxlint-disable typescript/no-require-imports -- node:test and the CommonJS workflow module intentionally use require(). */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  REQUEST_TIMEOUT_MS,
  VERIFY_WAIT_MS,
  verifyProduction,
} = require("./production-verification.cjs");

const ORIGIN = "https://westchasegi.com";
const REPO_ROOT = path.join(__dirname, "..", "..");
const WORKFLOW_PATH = path.join(__dirname, "..", "workflows", "production-verification.yml");
const SECURITY_HEADERS = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
};
const html = (lang, heading) =>
  `<!DOCTYPE html><html lang="${lang}" dir="ltr"><body><button lang="es">Español</button><h1 class="h1">${heading}</h1></body></html>`;
const LIVE_SITE = {
  "/en": { body: html("en", "Digestive health, in caring hands") },
  "/api/health": {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: '{"status":"ok"}',
  },
  "/en/appointment": { body: html("en", "Request an Appointment") },
  "/admin": {
    status: 410,
    headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" },
    body: null,
  },
  "/preview/forms/appointment-request/en": { status: 404, body: "Not found." },
  "/es/contact": { body: html("es", "Contáctenos") },
};

// Runs the verifier against an in-memory GitHub and site. `routes` overrides parts
// Of a route's response; its `onRequest` gets the request number and may throw.
// A `null` header is removed. Nothing here can reach the network.
async function runVerifier(
  t,
  {
    routes = {},
    deployment = "success",
    vercel = "success",
    expectedSha = "main-1",
    fetchMs = 0,
  } = {},
) {
  const requests = [];
  const summary = [];
  let elapsed = 0;
  const originalSha = process.env.EXPECTED_SHA;
  process.env.EXPECTED_SHA = expectedSha;
  t.after(() => {
    if (originalSha === undefined) delete process.env.EXPECTED_SHA;
    else process.env.EXPECTED_SHA = originalSha;
  });
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(url.startsWith(`${ORIGIN}/`), `${url} is not canonical HTTPS`);
    const route = url.slice(ORIGIN.length);
    requests.push({ route, ...init });
    if (route === "/en") elapsed += fetchMs;
    const { onRequest, ...override } = routes[route] || {};
    onRequest?.(requests.filter((request) => request.route === route).length);
    const page = {
      status: 200,
      ...LIVE_SITE[route],
      ...override,
      headers: {
        "content-type": "text/html; charset=utf-8",
        ...SECURITY_HEADERS,
        ...LIVE_SITE[route].headers,
        ...override.headers,
      },
    };
    const headers = Object.entries(page.headers).filter(([, value]) => value !== null);
    const response = new Response(page.body, { status: page.status, headers });
    Object.defineProperty(response, "url", { value: page.url || url });
    return response;
  });

  const core = {
    summary: {
      addHeading: (text) => (summary.push(text), core.summary),
      addTable: (rows) => (summary.push(...rows), core.summary),
      write: async () => summary.push("written"),
    },
  };
  let error = null;
  try {
    await verifyProduction({
      github: {
        rest: {
          repos: {
            getBranch: async () => ({ data: { commit: { sha: "main-1" } } }),
            listDeployments: async ({ sha, environment }) => ({
              data:
                sha === "main-1" && environment === "Production" && deployment ? [{ id: 7 }] : [],
            }),
            listDeploymentStatuses: async () => ({ data: [{ state: deployment }] }),
            getCombinedStatusForRef: async () => ({
              data: { statuses: [{ context: "Vercel", state: vercel }] },
            }),
          },
        },
      },
      context: { repo: { owner: "owner", repo: "repo" } },
      core,
      clock: {
        now: () => elapsed,
        sleep: async (ms) => {
          elapsed += ms;
        },
      },
    });
  } catch (caught) {
    error = caught;
  }
  fetchMock.mock.restore();
  return { error, requests, summary, elapsed };
}

test("production verifies when every route meets its contract", async (t) => {
  const { error, requests, summary } = await runVerifier(t);
  assert.equal(error, null);
  assert.deepEqual(
    requests.map(({ method, route }) => `${method} ${route}`),
    [
      "GET /en",
      "GET /api/health",
      "GET /en/appointment",
      "HEAD /admin",
      "GET /preview/forms/appointment-request/en",
      "GET /es/contact",
    ],
  );
  for (const request of requests) {
    assert.equal(request.redirect, "manual");
    assert.ok(request.signal instanceof AbortSignal);
  }
  assert.equal(summary[0], "Production verified");
  assert.equal(summary.at(-1), "written");
  assert.deepEqual(
    summary.slice(-1 - Object.keys(LIVE_SITE).length, -1).map(([url]) => url),
    Object.keys(LIVE_SITE).map((route) => `${ORIGIN}${route}`),
  );
});

test("equivalent header spellings still verify", async (t) => {
  const { error } = await runVerifier(t, {
    routes: {
      "/api/health": {
        headers: {
          "x-content-type-options": "nosniff, nosniff",
          "x-frame-options": "deny",
          "strict-transport-security": "includeSubDomains;max-age=63072001",
          "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
        },
      },
    },
  });
  assert.equal(error, null);
});

test("a wrong commit or an unsuccessful deployment never reaches the site", async (t) => {
  const cases = [
    ["commit", { expectedSha: "other" }, /expected other, but main is main-1/],
    ["failed", { deployment: "failure" }, /deployment ended in failure/],
    ["errored", { deployment: "error" }, /deployment ended in error/],
    ["pending", { deployment: "pending" }, /\(deployment pending\)/],
    ["absent", { deployment: null }, /\(deployment pending\)/],
    ["status", { vercel: "failure" }, /\(Vercel status failure\)/],
  ];
  for (const [name, options, expected] of cases) {
    await t.test(name, async (sub) => {
      const { error, requests, summary } = await runVerifier(sub, options);
      assert.match(error.message, expected);
      assert.deepEqual(requests, []);
      assert.deepEqual(summary, []);
    });
  }
});

test("each broken contract fails with its route and condition, and no summary", async (t) => {
  const secret = "private-response-detail";
  const cases = [
    ["/en", { body: html("en", secret) }, "English homepage heading missing"],
    ["/en", { status: 500, body: secret }, "HTTP 500"],
    ["/api/health", { status: 503, body: secret }, "HTTP 503"],
    ["/api/health", { status: 204, body: null }, "HTTP 204"],
    ["/api/health", { body: `{"status":"ok" ${secret}` }, "malformed JSON"],
    ["/api/health", { body: `{"status":"${secret}"}` }, "health status is not ok"],
    ["/api/health", { body: "null" }, "health status is not ok"],
    ["/api/health", { headers: { "content-type": "text/html" } }, "response is not JSON"],
    ["/en/appointment", { body: html("en", secret) }, "English appointment heading missing"],
    [
      "/en/appointment",
      { body: `${html("en", "Request an Appointment")}<form action="/api/requests/form">` },
      "page still posts to /api/requests",
    ],
    [
      "/en/appointment",
      { body: `${html("en", "Request an Appointment")}<a href="/preview/forms/new-patient/en">` },
      "page links to a simulated form",
    ],
    ["/admin", { status: 200 }, "HTTP 200"],
    ["/admin", { status: 404 }, "HTTP 404"],
    [
      "/admin",
      { status: 307, headers: { location: `/admin/login?token=${secret}` } },
      "unexpected redirect (HTTP 307)",
    ],
    ["/admin", { headers: { "cache-control": null } }, "Cache-Control lacks no-store"],
    ["/admin", { headers: { "x-robots-tag": "nofollow" } }, "X-Robots-Tag lacks noindex"],
    ["/admin", { headers: { "set-cookie": secret } }, "response sets a cookie"],
    ["/preview/forms/appointment-request/en", { status: 200, body: secret }, "HTTP 200"],
    ["/es/contact", { body: html("en", "Contact Us") }, "document language is not Spanish"],
    ["/es/contact", { body: html("en", "Contáctenos") }, "document language is not Spanish"],
    ["/es/contact", { body: html("es", "Contact Us") }, "Spanish contact heading missing"],
    [
      "/es/contact",
      { status: 308, headers: { location: "/en/contact" } },
      "unexpected redirect (HTTP 308)",
    ],
    ["/es/contact", { url: `${ORIGIN}/en/contact` }, "unexpected destination"],
    ["/es/contact", { url: "http://westchasegi.com/es/contact" }, "unexpected destination"],
  ];
  const badHeaders = [
    ["strict-transport-security", null, "missing or weak Strict-Transport-Security"],
    [
      "strict-transport-security",
      "max-age=0; includeSubDomains",
      "missing or weak Strict-Transport-Security",
    ],
    ["strict-transport-security", "max-age=63072000", "missing or weak Strict-Transport-Security"],
    ["x-content-type-options", null, "X-Content-Type-Options is not nosniff"],
    ["x-content-type-options", "sniff", "X-Content-Type-Options is not nosniff"],
    ["x-frame-options", null, "X-Frame-Options is not DENY"],
    ["x-frame-options", "SAMEORIGIN", "X-Frame-Options is not DENY"],
    ["content-security-policy", null, "Content-Security-Policy does not refuse framing"],
    [
      "content-security-policy",
      "frame-ancestors 'self'",
      "Content-Security-Policy does not refuse framing",
    ],
  ];
  for (const route of Object.keys(LIVE_SITE)) {
    for (const [name, value, reason] of badHeaders) {
      cases.push([route, { headers: { [name]: value } }, reason]);
    }
  }
  for (const [route, override, reason] of cases) {
    await t.test(`${route}: ${reason}`, async (sub) => {
      const { error, requests, summary } = await runVerifier(sub, {
        routes: { [route]: override },
      });
      assert.equal(
        error?.message,
        `Production did not become verifiably healthy for main-1 (${route}: ${reason})`,
      );
      assert.equal(requests.filter((request) => request.route === route).length, 20);
      assert.deepEqual(summary, []);
    });
  }
});

test("network errors and timeouts are retried, then reported without their detail", async (t) => {
  const failures = {
    "network error": () => {
      throw new TypeError("private-response-detail");
    },
    "timed out": () => {
      throw new DOMException("private-response-detail", "TimeoutError");
    },
  };
  for (const [reason, fail] of Object.entries(failures)) {
    await t.test(`${reason}: recovers`, async (sub) => {
      const { error, elapsed, summary } = await runVerifier(sub, {
        routes: { "/api/health": { onRequest: (count) => count < 3 && fail() } },
      });
      assert.equal(error, null);
      assert.equal(elapsed, 60_000);
      assert.equal(summary.at(-1), "written");
    });
    await t.test(`${reason}: exhausts`, async (sub) => {
      const { error, requests, summary } = await runVerifier(sub, {
        routes: { "/api/health": { onRequest: fail } },
      });
      assert.equal(
        error.message,
        `Production did not become verifiably healthy for main-1 (/api/health: ${reason})`,
      );
      assert.equal(requests.filter(({ route }) => route === "/api/health").length, 20);
      assert.deepEqual(summary, []);
    });
  }
});

test("slow production attempts stop inside the workflow timeout", async (t) => {
  const { error, elapsed, summary } = await runVerifier(t, {
    fetchMs: REQUEST_TIMEOUT_MS,
    routes: { "/en": { status: 504 } },
  });
  assert.match(error.message, /\/en: HTTP 504/);
  assert.deepEqual(summary, []);
  const workflow = fs.readFileSync(WORKFLOW_PATH, "utf8");
  const jobMs = Number(workflow.match(/timeout-minutes: (\d+)/)[1]) * 60_000;
  assert.ok(elapsed <= VERIFY_WAIT_MS + REQUEST_TIMEOUT_MS);
  // Two minutes for checkout and the GitHub reads.
  assert.ok(VERIFY_WAIT_MS + REQUEST_TIMEOUT_MS + 120_000 <= jobMs);
});

test("the workflow runs the standalone read-only verifier", () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, "utf8");
  assert.match(workflow, /\.\/\.github\/scripts\/production-verification\.cjs/);
  assert.doesNotMatch(workflow, /dependency-automation\.cjs/);
  assert.match(
    workflow,
    /^permissions:\n  contents: read\n  deployments: read\n  statuses: read$/m,
  );
  const source = fs.readFileSync(path.join(__dirname, "production-verification.cjs"), "utf8");
  assert.doesNotMatch(
    source,
    /createCommitStatus|pulls\.merge|createWorkflowDispatch|addLabels|removeLabel/,
  );
});

test("the verifier's fixtures match what the application source sends", () => {
  const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
  const config = read("next.config.ts").toLowerCase();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.ok(config.includes(`{ key: "${name}", value: "${value.toLowerCase()}" }`), name);
  }
  const dictionaries = "src/site/localization/dictionaries";
  assert.match(read(`${dictionaries}/en.ts`), /heroTitle: "Digestive health, in caring hands"/);
  assert.match(read(`${dictionaries}/es.ts`), /^ {2}contact: \{\n {4}title: "Contáctenos"/m);
  assert.match(read(`${dictionaries}/en.ts`), /^ {2}contact: \{\n {4}title: "Contact Us"/m);
  assert.match(read("src/app/api/health/route.ts"), /\{ status: "ok" \}/);
  assert.match(read(`${dictionaries}/en.ts`), /title: "Request an Appointment"/);
  const proxy = read("src/proxy.ts").toLowerCase();
  for (const [name, value] of Object.entries(LIVE_SITE["/admin"].headers)) {
    assert.ok(proxy.includes(`"${name}": "${value}"`), name);
  }
  assert.match(proxy, /plainanswer\(request, 410,/);
  assert.match(proxy, /plainanswer\(request, 404,/);
});
