// The front door: language choice at `/`, patient details stripped from old
// Links, the retired portal, and the simulated forms kept off Production.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { NextRequest } from "next/server";

import { locales } from "@/domains/practice/site";
import { LEGACY_PATIENT_QUERY_PARAMS, proxy } from "@/proxy";

const ORIGIN = "https://westchasegi.com";
const PREVIEW_FORMS = [
  "/preview/forms/appointment-request/en",
  "/preview/forms/new-patient/es",
] as const;

const vercelEnv = process.env.VERCEL_ENV;

function setVercelEnv(value: string | undefined) {
  if (value === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = value;
}

function visit(path: string, headers: Record<string, string> = {}, method = "GET") {
  return proxy(new NextRequest(new URL(path, ORIGIN), { headers, method }));
}

function location(response: Response): string | undefined {
  return response.headers.get("location")?.replace(ORIGIN, "");
}

void describe("proxy", () => {
  afterEach(() => {
    setVercelEnv(vercelEnv);
  });

  void it("sends `/` to the visitor's language without letting a cache keep it", () => {
    const cases: [Record<string, string>, string][] = [
      [{}, "/en"],
      [{ "accept-language": "es-US,es;q=0.9" }, "/es"],
      [{ "accept-language": "en;q=0.3, ko;q=0.8, vi;q=0.5" }, "/ko"],
      [{ "accept-language": "fr-FR, ar;q=0.4" }, "/ar"],
      [{ "accept-language": "es;q=0, vi;q=0.1" }, "/vi"],
      [{ "accept-language": "fr-FR, de;q=0.8" }, "/en"],
      [{ "accept-language": "es", cookie: "wgi-locale=vi" }, "/vi"],
      [{ "accept-language": "es", cookie: "wgi-locale=xx" }, "/es"],
    ];
    for (const [headers, expected] of cases) {
      const response = visit("/", headers);
      assert.equal(response.status, 307);
      assert.equal(location(response), expected, JSON.stringify(headers));
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("vary"), "Accept-Language, Cookie");
    }
  });

  void it("strips patient details from old form links in every language", () => {
    assert.deepEqual(
      [...LEGACY_PATIENT_QUERY_PARAMS],
      ["name", "phone", "email", "location", "time", "message"],
    );
    for (const locale of locales) {
      for (const page of ["appointment", "contact"]) {
        const path = `/${locale}/${page}`;
        for (const param of LEGACY_PATIENT_QUERY_PARAMS) {
          const response = visit(`${path}?${param}=sample&utm_source=newsletter`);
          assert.equal(response.status, 301, `${path} ${param}`);
          assert.equal(location(response), `${path}?utm_source=newsletter`);
        }
        const all = LEGACY_PATIENT_QUERY_PARAMS.map((param) => `${param}=sample`).join("&");
        assert.equal(location(visit(`${path}?${all}`)), path);
        assert.equal(visit(`${path}?utm_source=newsletter`).status, 200);
      }
    }
  });

  void it("answers the retired portal with 410 and no cookie", async () => {
    for (const path of ["/admin", "/admin/login", "/admin/requests/123"]) {
      for (const method of ["GET", "HEAD"]) {
        const response = visit(path, { cookie: "sb-example-auth-token=stale" }, method);
        assert.equal(response.status, 410, `${method} ${path}`);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
        assert.equal(response.headers.get("set-cookie"), null);
        assert.equal((await response.text()) === "", method === "HEAD");
      }
    }
    assert.equal(visit("/administrator").status, 200);
  });

  void it("refuses the simulated forms on Production", () => {
    setVercelEnv("production");
    for (const path of PREVIEW_FORMS) {
      const response = visit(path);
      assert.equal(response.status, 404, path);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    }
  });

  void it("lets the simulated forms through elsewhere, uncached and unlisted", () => {
    for (const environment of [undefined, "development", "preview"]) {
      setVercelEnv(environment);
      for (const path of PREVIEW_FORMS) {
        const response = visit(path);
        assert.equal(response.status, 200, `${environment} ${path}`);
        assert.equal(response.headers.get("x-middleware-next"), "1");
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
        assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      }
    }
  });
});
