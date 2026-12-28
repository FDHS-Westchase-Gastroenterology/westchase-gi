"use strict";

// Production verification starts no attempt after this, so it reports its own
// Failure before the 15-minute job timeout can cut it off.
const VERIFY_WAIT_MS = 12 * 60_000;
const POLL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 20_000;
const CANONICAL_ORIGIN = "https://westchasegi.com";
const HSTS_MIN_SECONDS = 63_072_000;

const systemClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const directives = (value, separator) =>
  (value || "")
    .toLowerCase()
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);

// The security headers next.config.ts sends on every response. A header set by
// Both the config and a route may arrive twice, joined by commas.
function securityHeaderFailures(headers) {
  const everyValueIs = (name, expected) => {
    const values = directives(headers.get(name), ",");
    return values.length > 0 && values.every((value) => value === expected);
  };
  const hsts = directives(headers.get("strict-transport-security"), ";");
  const maxAge = hsts.find((item) => /^max-age=\d+$/.test(item));
  const framingRefused = directives(headers.get("content-security-policy"), ",").some(
    (policy) =>
      directives(policy, ";").find((item) => /^frame-ancestors(\s|$)/.test(item)) ===
      "frame-ancestors 'none'",
  );
  return [
    (!maxAge ||
      Number(maxAge.slice("max-age=".length)) < HSTS_MIN_SECONDS ||
      !hsts.includes("includesubdomains")) &&
      "missing or weak Strict-Transport-Security",
    !everyValueIs("x-content-type-options", "nosniff") && "X-Content-Type-Options is not nosniff",
    !everyValueIs("x-frame-options", "deny") && "X-Frame-Options is not DENY",
    !framingRefused && "Content-Security-Policy does not refuse framing",
  ].filter(Boolean);
}

/** The JSON a response holds, or undefined when it holds none. */
async function jsonOf(response) {
  if (!/^application\/json\s*(;|$)/i.test(response.headers.get("content-type") || "")) {
    return undefined;
  }
  try {
    return JSON.parse(await response.text());
  } catch {
    return undefined;
  }
}

/** Whether the staff portal's own policy is there: next.config.ts alone sends one without a nonce. */
function portalPolicyFailure(headers) {
  const policy = new Map(
    directives(headers.get("content-security-policy"), ";").map((directive) => {
      const [name, ...sources] = directive.split(/\s+/);
      return [name, sources];
    }),
  );
  const scripts = policy.get("script-src") || [];
  if (!scripts.some((source) => source.startsWith("'nonce-"))) return "scripts need no nonce";
  if (scripts.includes("'unsafe-inline'")) return "inline scripts run";
  return policy.get("connect-src")?.join(" ") !== "'self'" && "pages may reach another server";
}

// Each `failure` returns a fixed description, never response content.
const PRODUCTION_ROUTES = [
  {
    // The build marks its pages with the commit it was made from. Until the new
    // Release has replaced the old one, another commit answers here.
    path: "/en",
    failure: async (response, expectedSha) => {
      const body = await response.text();
      if (!body.includes(`data-dpl-id="${expectedSha}"`)) return "another commit is served";
      return (
        !body.includes("Digestive health, in caring hands") && "English homepage heading missing"
      );
    },
  },
  {
    path: "/api/health",
    failure: async (response) =>
      (await jsonOf(response))?.status !== "ok" && "health status is not ok",
  },
  {
    // The release reaches Medplum and its tables, and the project there has the
    // Definitions it was built with.
    path: "/api/ready",
    failure: async (response) => (await jsonOf(response))?.ready !== true && "it is not ready",
  },
  {
    // Headers only: the sign-in form is never downloaded or submitted.
    path: "/admin/login",
    method: "HEAD",
    failure: (response) => {
      const cache = directives(response.headers.get("cache-control"), ",");
      const missing = ["private", "no-store"].filter((item) => !cache.includes(item));
      if (missing.length > 0) return `Cache-Control lacks ${missing.join(" and ")}`;
      return portalPolicyFailure(response.headers);
    },
  },
  {
    // The page's own language and heading. Spanish text elsewhere proves nothing:
    // The language chooser puts some on every locale's page.
    path: "/es/contact",
    failure: async (response) => {
      const body = await response.text();
      if (!/<html\b[^>]*\slang="es"/.test(body)) return "document language is not Spanish";
      return !/<h1\b[^>]*>\s*Contáctenos\s*<\/h1>/.test(body) && "Spanish contact heading missing";
    },
  },
];

async function routeFailures({ path, method = "GET", failure }, expectedSha) {
  const url = `${CANONICAL_ORIGIN}${path}`;
  try {
    const response = await fetch(url, {
      method,
      redirect: "manual",
      headers: { "user-agent": "westchase-gi-production-verifier/1" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.redirected || response.url !== url) return [`${path}: unexpected destination`];
    if (response.status >= 300 && response.status < 400) {
      return [`${path}: unexpected redirect (HTTP ${response.status})`];
    }
    if (response.status !== 200) return [`${path}: HTTP ${response.status}`];
    return [await failure(response, expectedSha), ...securityHeaderFailures(response.headers)]
      .filter(Boolean)
      .map((reason) => `${path}: ${reason}`);
  } catch (error) {
    return [`${path}: ${error?.name === "TimeoutError" ? "timed out" : "network error"}`];
  }
}

async function verifyProduction({ github, context, core, clock = systemClock }) {
  const deadline = clock.now() + VERIFY_WAIT_MS;
  const { owner, repo } = context.repo;
  const { data: main } = await github.rest.repos.getBranch({
    owner,
    repo,
    branch: "main",
  });
  const expectedSha = process.env.EXPECTED_SHA || main.commit.sha;
  if (main.commit.sha !== expectedSha) {
    throw new Error(
      `Production verification expected ${expectedSha}, but main is ${main.commit.sha}`,
    );
  }

  const attempts = 20;
  let lastState = "pending";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const routes = PRODUCTION_ROUTES.map((route) => routeFailures(route, expectedSha));
    const failures = (await Promise.all(routes)).flat();
    if (!failures.length) {
      await core.summary
        .addHeading("Production verified")
        .addTable([
          [
            { data: "Check", header: true },
            { data: "Result", header: true },
          ],
          ["Commit", expectedSha],
          ...PRODUCTION_ROUTES.map(({ path }) => [`${CANONICAL_ORIGIN}${path}`, "verified"]),
        ])
        .write();
      return;
    }
    lastState = failures.join("; ");

    if (attempt === attempts || clock.now() + POLL_MS >= deadline) break;
    await clock.sleep(POLL_MS);
  }

  throw new Error(`Production did not become verifiably healthy for ${expectedSha} (${lastState})`);
}

module.exports = {
  REQUEST_TIMEOUT_MS,
  VERIFY_WAIT_MS,
  verifyProduction,
};
