import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, it } from "node:test";

import { NextRequest } from "next/server";

import type { Json } from "@/platform/json";

/* Who may enter, told apart from "nobody could check": the real auth module and proxy against a
   stand-in for Supabase. Only `cookies()` is replaced, because it needs a live Next.js request. */

const cookieJar: { name: string; value: string }[] = [];
const cookieWrites: { name: string; value: string }[] = [];
Object.assign(globalThis, {
  testCookieStore: {
    getAll: () => cookieJar,
    get: () => null,
    set: (name: string, value: string) => {
      cookieWrites.push({ name, value });
    },
  },
});
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "next/headers"
      ? {
          url: "data:text/javascript,export const cookies = async () => globalThis.testCookieStore",
          shortCircuit: true,
        }
      : nextResolve(specifier, context),
});

const { getSessionUser, PortalAuthorizationError, requireRole } =
  await import("@/platform/session/auth");
const { authGaveNoAnswer, nullWhenUnavailable, PortalUnavailableError } =
  await import("@/platform/session/availability");
const { GET: readFlyer } =
  await import("@/app/admin/(portal)/review-flyers/assets/[filename]/route");
const { GET: readFlyerZip } = await import("@/app/admin/(portal)/review-flyers/zip/[key]/route");
const { proxy } = await import("@/proxy");
const { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } =
  await import("@supabase/supabase-js");

const ORIGIN = "https://portal.example.test";
const USER = { id: "00000000-0000-4000-8000-000000000001", email: "desk@mock.com" };
const PROFILE = {
  email: USER.email,
  display_name: "Front Desk",
  role: "staff",
  active: true,
  onboarded_at: "2026-01-01T00:00:00Z",
  staff_tours: [],
};

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { x = "", y = "" } = publicKey.export({ format: "jwk" });
const SIGNING_KEYS = {
  keys: [{ kty: "EC", crv: "P-256", x, y, kid: "unit", alg: "ES256", use: "sig" }],
};

function accessToken(expiresAt: number): string {
  const part = (value: Json) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "ES256", typ: "JWT", kid: "unit" })}.${part({ sub: USER.id, exp: expiresAt })}`;
  const signature = sign("sha256", Buffer.from(body), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${body}.${signature.toString("base64url")}`;
}

/** One stand-in answer: a JSON body, an error status, or a dropped connection. */
type Answer = { readonly status: number; readonly body: Json } | "dropped";
const ok = (body: Json): Answer => ({ status: 200, body });
const DOWN: Answer = { status: 503, body: {} };

const realFetch = globalThis.fetch;
let project = 0;
let calls: string[] = [];
interface Supabase {
  keys: Answer;
  user: Answer;
  token: Answer;
  profile: Answer;
}
let supabase: Supabase;

async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  const answer = pathname.endsWith("jwks.json")
    ? supabase.keys
    : pathname === "/auth/v1/user"
      ? supabase.user
      : pathname === "/auth/v1/token"
        ? supabase.token
        : pathname === "/rest/v1/staff_profiles"
          ? supabase.profile
          : ok([]);
  calls.push(pathname);
  if (answer === "dropped") throw new TypeError("fetch failed");
  return Promise.resolve(Response.json(answer.body, { status: answer.status }));
}

function signIn({ expired = false } = {}): void {
  const expiresAt = Math.floor(Date.now() / 1000) + (expired ? -3600 : 3600);
  const session = {
    access_token: accessToken(expiresAt),
    refresh_token: "unit",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: expiresAt,
    user: USER,
  };
  cookieJar.push({
    name: `sb-unit${project}-auth-token`,
    value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
  });
}

beforeEach(() => {
  /* A new project each time, because auth-js keeps signing keys per project for ten minutes. */
  project += 1;
  process.env.NEXT_PUBLIC_SUPABASE_URL = `https://unit${project}.supabase.co`;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "unit-publishable";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-service";
  cookieJar.length = 0;
  cookieWrites.length = 0;
  calls = [];
  supabase = {
    keys: ok(SIGNING_KEYS),
    user: ok(USER),
    token: { status: 400, body: { code: "refresh_token_not_found", message: "gone" } },
    profile: ok([PROFILE]),
  };
  globalThis.fetch = fakeFetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** The refusals that must keep sending staff to sign-in, exactly as before. */
const REFUSED = {
  "no session": () => {
    cookieJar.length = 0;
  },
  "an expired session": () => {
    signIn({ expired: true });
  },
  "a revoked session": () => {
    signIn();
    supabase.user = { status: 403, body: { code: "session_not_found", message: "gone" } };
  },
  "a rejected token": () => {
    signIn();
    supabase.user = { status: 401, body: { message: "bad token" } };
  },
  "a deactivated account": () => {
    signIn();
    supabase.profile = ok([{ ...PROFILE, active: false }]);
  },
  "an account still being set up": () => {
    signIn();
    supabase.profile = ok([{ ...PROFILE, onboarded_at: null }]);
  },
  "an account with no staff profile": () => {
    signIn();
    supabase.profile = ok([]);
  },
} satisfies Record<string, () => void>;

const UNAVAILABLE = {
  "Auth answers 503": () => {
    supabase.user = DOWN;
  },
  "Auth drops the connection": () => {
    supabase.user = "dropped";
  },
  "Auth limits the rate": () => {
    supabase.user = { status: 429, body: { message: "slow down" } };
  },
  "the staff read answers 503": () => {
    supabase.profile = DOWN;
  },
  "the staff read drops the connection": () => {
    supabase.profile = "dropped";
  },
} satisfies Record<string, () => void>;

void describe("requireRole", () => {
  void it("admits active staff, and keeps an admin action from them", async () => {
    signIn();
    assert.equal((await requireRole("staff")).id, USER.id);
    await assert.rejects(requireRole("admin"), { name: "PortalAuthorizationError", status: 403 });
  });

  for (const [name, arrange] of Object.entries(REFUSED)) {
    void it(`treats ${name} as signed out`, async () => {
      arrange();
      assert.equal(await getSessionUser(), null);
      await assert.rejects(requireRole("staff"), {
        message: "NEXT_REDIRECT",
        digest: /\/admin\/login/,
      });
      await assert.rejects(
        requireRole("staff", { unauthenticated: "throw" }),
        (error) => error instanceof PortalAuthorizationError && error.status === 401,
      );
    });
  }

  for (const [name, arrange] of Object.entries(UNAVAILABLE)) {
    void it(`neither admits nor redirects when ${name}`, async () => {
      signIn();
      arrange();
      await assert.rejects(getSessionUser(), PortalUnavailableError);
      await assert.rejects(requireRole("staff"), PortalUnavailableError);
      await assert.rejects(
        requireRole("admin", { unauthenticated: "throw" }),
        PortalUnavailableError,
      );
    });
  }
  void it("does not wipe cookies when an expired token hits a refresh outage", async () => {
    for (const token of [
      DOWN,
      "dropped",
      { status: 408, body: { message: "timed out" } },
      { status: 429, body: { message: "slow down" } },
    ] as const) {
      cookieJar.length = 0;
      cookieWrites.length = 0;
      signIn({ expired: true });
      supabase.token = token;
      await assert.rejects(getSessionUser(), PortalUnavailableError);
      assert.deepEqual(cookieWrites, []);
    }
  });
  void it("preserves rotated session cookies when refresh succeeds but /user fails", async () => {
    const freshExpiresAt = Math.floor(Date.now() / 1000) + 3600;
    signIn({ expired: true });
    supabase.token = ok({
      access_token: accessToken(freshExpiresAt),
      refresh_token: "rotated",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: freshExpiresAt,
      user: USER,
    });
    supabase.user = DOWN;
    await assert.rejects(getSessionUser(), PortalUnavailableError);
    assert.equal(
      cookieWrites.some((cookie) => cookie.value !== ""),
      true,
    );
  });
});

void describe("route handlers in an outage", () => {
  void it("answer 503 and run nothing", async () => {
    signIn();
    supabase.profile = DOWN;
    const get = new Request(ORIGIN);
    const flyer = await readFlyer(get, { params: Promise.resolve({ filename: "x.pdf" }) });
    const zip = await readFlyerZip(get, { params: Promise.resolve({ key: "x" }) });
    assert.deepEqual([flyer.status, zip.status], [503, 503]);
  });
});

void describe("the proxy", () => {
  const ask = async (
    path: string,
    method = "GET",
    extraHeaders: Readonly<Record<string, string>> = {},
  ) =>
    proxy(
      new NextRequest(`${ORIGIN}${path}`, {
        method,
        headers: {
          cookie: cookieJar.map(({ name, value }) => `${name}=${value}`).join("; "),
          ...extraHeaders,
        },
      }),
    );
  const passedOn = (response: Response) => response.headers.get("x-middleware-next") === "1";

  void it("passes a verified session on", async () => {
    signIn();
    assert.equal(passedOn(await ask("/admin")), true);
  });

  for (const name of ["no session", "an expired session"] as const) {
    void it(`sends ${name} to sign-in`, async () => {
      REFUSED[name]();
      const response = await ask("/admin");
      assert.equal(response.status, 307);
      assert.equal(response.headers.get("location"), `${ORIGIN}/admin/login`);
    });
  }

  void it("answers an outage itself when the signing keys cannot be read", async () => {
    signIn();
    for (const keys of [DOWN, "dropped"] as const) {
      supabase.keys = keys;
      const page = await ask("/admin/schedule");
      assert.equal(page.headers.get("x-middleware-rewrite"), `${ORIGIN}/admin/unavailable`);
      assert.equal(passedOn(page), false);

      const action = await ask("/admin/schedule", "POST");
      assert.equal(action.status, 503);
      assert.equal(passedOn(action), false);
      assert.equal(action.headers.get("x-middleware-rewrite"), null);
    }
  });

  void it("serves the outage page without a check, so its rewrite cannot loop", async () => {
    signIn();
    supabase.keys = DOWN;
    assert.equal(passedOn(await ask("/admin/unavailable")), true);
    assert.deepEqual(calls, []);
  });

  void it("passes Server Action POSTs through during an outage without wiping cookies", async () => {
    signIn({ expired: true });
    supabase.token = { status: 429, body: { message: "slow down" } };

    const page = await ask("/admin/schedule");
    assert.equal(page.headers.get("x-middleware-rewrite"), `${ORIGIN}/admin/unavailable`);
    assert.deepEqual(page.cookies.getAll(), []);

    const serverAction = await ask("/admin/schedule", "POST", { "next-action": "act_123" });
    assert.equal(passedOn(serverAction), true);
    assert.deepEqual(serverAction.cookies.getAll(), []);
  });

  void it("preserves rotated session cookies when refresh succeeds but JWKS fails", async () => {
    const freshExpiresAt = Math.floor(Date.now() / 1000) + 3600;
    signIn({ expired: true });
    supabase.token = ok({
      access_token: accessToken(freshExpiresAt),
      refresh_token: "rotated",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: freshExpiresAt,
      user: USER,
    });
    supabase.keys = DOWN;

    const page = await ask("/admin/schedule");
    assert.equal(page.headers.get("x-middleware-rewrite"), `${ORIGIN}/admin/unavailable`);
    assert.equal(
      page.cookies.getAll().some((cookie) => cookie.value !== ""),
      true,
    );
  });

  void it("still opens the sign-in page then", async () => {
    signIn();
    supabase.keys = DOWN;
    assert.equal(passedOn(await ask("/admin/login")), true);
  });
});

void describe("authGaveNoAnswer", () => {
  void it("separates no answer from an answer of no", () => {
    assert.equal(authGaveNoAnswer(null), false);
    assert.equal(authGaveNoAnswer(new AuthSessionMissingError()), false);
    assert.equal(authGaveNoAnswer(new AuthApiError("no", 403, "bad_jwt")), false);
    assert.equal(authGaveNoAnswer(new AuthApiError("down", 507, "server_error")), true);
    assert.equal(authGaveNoAnswer(new AuthRetryableFetchError("down", 503)), true);
    assert.equal(authGaveNoAnswer(new AuthRetryableFetchError("timed out", 0)), true);
  });
});

void describe("nullWhenUnavailable", () => {
  void it("hides only an outage", () => {
    assert.equal(nullWhenUnavailable(new PortalUnavailableError()), null);
    const refusal = new PortalAuthorizationError(401);
    assert.throws(() => nullWhenUnavailable(refusal), refusal);
  });
});
