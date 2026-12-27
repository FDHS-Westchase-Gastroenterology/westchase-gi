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

function latestStatus(statuses, contextName) {
  return statuses
    .filter((status) => status.context === contextName)
    .sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime(),
    )[0];
}

async function productionDeploymentState(github, owner, repo, sha) {
  const deployments = await github.rest.repos.listDeployments({
    owner,
    repo,
    sha,
    environment: "Production",
    per_page: 20,
  });
  if (!deployments.data.length) return "pending";

  const statuses = await github.rest.repos.listDeploymentStatuses({
    owner,
    repo,
    deployment_id: deployments.data[0].id,
    per_page: 100,
  });
  return statuses.data[0]?.state || "pending";
}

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

// Each `failure` returns a fixed description, never response content: JSON.parse
// Errors, for one, quote the body.
const PRODUCTION_ROUTES = [
  {
    path: "/en",
    failure: async (response) =>
      !(await response.text()).includes("Digestive health, in caring hands") &&
      "English homepage heading missing",
  },
  {
    path: "/api/health",
    failure: async (response) => {
      if (!/^application\/json\s*(;|$)/i.test(response.headers.get("content-type") || "")) {
        return "response is not JSON";
      }
      const body = await response.text();
      try {
        return JSON.parse(body)?.status !== "ok" && "health status is not ok";
      } catch {
        return "malformed JSON";
      }
    },
  },
  {
    // Patient details are only ever typed on the clinic's own forms, and the
    // Simulated ones stay on Preview.
    path: "/en/appointment",
    failure: async (response) => {
      const body = await response.text();
      if (!/<h1\b[^>]*>\s*Request an Appointment\s*<\/h1>/.test(body)) {
        return "English appointment heading missing";
      }
      if (body.includes("/api/requests")) return "page still posts to /api/requests";
      return body.includes("/preview/forms") && "page links to a simulated form";
    },
  },
  {
    // The staff portal is retired: no sign-in page and no session cookie.
    path: "/admin",
    method: "HEAD",
    expectedStatus: 410,
    failure: ({ headers }) => {
      if (!directives(headers.get("cache-control"), ",").includes("no-store")) {
        return "Cache-Control lacks no-store";
      }
      if (!directives(headers.get("x-robots-tag"), ",").includes("noindex")) {
        return "X-Robots-Tag lacks noindex";
      }
      return headers.has("set-cookie") && "response sets a cookie";
    },
  },
  {
    path: "/preview/forms/appointment-request/en",
    expectedStatus: 404,
    failure: () => false,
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

async function routeFailures({ path, method = "GET", expectedStatus = 200, failure }) {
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
    if (response.status !== expectedStatus) return [`${path}: HTTP ${response.status}`];
    return [await failure(response), ...securityHeaderFailures(response.headers)]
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
    const deploymentState = await productionDeploymentState(github, owner, repo, expectedSha);
    lastState = `deployment ${deploymentState}`;
    if (["error", "failure"].includes(deploymentState)) {
      throw new Error(`Vercel Production deployment ended in ${deploymentState}`);
    }

    const statusResponse = await github.rest.repos.getCombinedStatusForRef({
      owner,
      repo,
      ref: expectedSha,
      per_page: 100,
    });
    const vercel = latestStatus(statusResponse.data.statuses, "Vercel");
    if (deploymentState === "success" && vercel?.state !== "success") {
      lastState = `Vercel status ${vercel?.state || "missing"}`;
    } else if (deploymentState === "success") {
      const failures = (await Promise.all(PRODUCTION_ROUTES.map(routeFailures))).flat();
      if (!failures.length) {
        await core.summary
          .addHeading("Production verified")
          .addTable([
            [
              { data: "Check", header: true },
              { data: "Result", header: true },
            ],
            ["Commit", expectedSha],
            ["Vercel Production", deploymentState],
            ...PRODUCTION_ROUTES.map(({ path }) => [`${CANONICAL_ORIGIN}${path}`, "verified"]),
          ])
          .write();
        return;
      }
      lastState = failures.join("; ");
    }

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
