import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { NextRequest } from "next/server";

import { completeOnboarding } from "@/domains/staff/server/own-account";
import type { Actor } from "@/platform/session/auth";
import type { TokenPair } from "@/platform/session/identity-provider";

import { browser, forgetBrowser } from "../../support/browser";
import { startMedplum } from "../../support/medplum";
import type { Fault, TestMedplum } from "../../support/medplum";
import { silence } from "../../support/tables";

/* Who may enter, told apart from "nobody could check": the real session modules and proxy, on a
   Medplum server and the app's own tables. */

const { beginSession, endSession, getSessionUser, PortalAuthorizationError, requireRole } =
  await import("@/platform/session/auth");
const { nullWhenUnavailable, PortalUnavailableError } =
  await import("@/platform/session/availability");
const { deactivateAccount, inviteAccount, resetSignIn } =
  await import("@/domains/staff/server/management");
const { openSetupLink } = await import("@/domains/staff/server/setup-links");
const { setPassword, refreshTokens } = await import("@/platform/session/identity-provider");
const { GET: readFlyer } =
  await import("@/app/admin/(portal)/review-flyers/assets/[filename]/route");
const { GET: readFlyerZip } = await import("@/app/admin/(portal)/review-flyers/zip/[key]/route");
const { proxy } = await import("@/proxy");
const { enrollAndSignIn, memberWith, openMailbox, workerRound } =
  await import("../../support/staff");

const ORIGIN = "https://portal.example.test";
const EMAIL = "desk@mock.com";
const PASSWORD = "a fictional pass phrase 27";
const DOWN: Fault = async () => Promise.resolve(new Response("{}", { status: 503 }));
const DROPPED: Fault = async () => Promise.reject(new TypeError("fetch failed"));
const BUSY: Fault = async () => Promise.resolve(new Response("{}", { status: 429 }));

let medplum: TestMedplum;
let admin: Actor;
let tokens: TokenPair;
let memberId: string;

/** A colleague at the front desk with a finished account, signed in in this browser. */
beforeEach(async () => {
  forgetBrowser();
  medplum = await startMedplum();
  admin = await medplum.staff("admin", "Avery Admin");
  const mailbox = openMailbox();
  await inviteAccount(admin, { email: EMAIL, displayName: "Front Desk", role: "staff" });
  await workerRound(mailbox);
  const opened = await openSetupLink("invite", mailbox.lastLink().token);
  assert.ok(opened);
  await setPassword(opened.grant, PASSWORD);
  ({ tokens } = await enrollAndSignIn(EMAIL, PASSWORD));
  ({ memberId } = tokens);
  await completeOnboarding(memberId);
  await beginSession(tokens);
});

const signedOut = async () => {
  assert.equal(await getSessionUser(), null);
  await assert.rejects(requireRole("staff"), {
    message: "NEXT_REDIRECT",
    digest: /\/admin\/login/u,
  });
  await assert.rejects(
    requireRole("staff", { unauthenticated: "throw" }),
    (error) => error instanceof PortalAuthorizationError && error.status === 401,
  );
};

const unanswered = async () => {
  await assert.rejects(getSessionUser(), PortalUnavailableError);
  await assert.rejects(requireRole("staff"), PortalUnavailableError);
  await assert.rejects(requireRole("admin", { unauthenticated: "throw" }), PortalUnavailableError);
};

void describe("requireRole", () => {
  void it("admits active staff, and keeps an admin action from them", async () => {
    const user = await requireRole("staff");
    assert.equal(user.id, memberId);
    assert.equal(user.email, EMAIL);
    assert.equal(user.displayName, "Front Desk");
    await assert.rejects(requireRole("admin"), { name: "PortalAuthorizationError", status: 403 });
  });

  void it("treats a browser without a session as signed out", async () => {
    forgetBrowser();
    await signedOut();
  });

  void it("treats a handle nobody issued as signed out", async () => {
    for (const name of browser.cookies.keys()) browser.cookies.set(name, "made-up-handle");
    await signedOut();
  });

  void it("treats a person who signed out as signed out, and ends their tokens", async () => {
    await endSession();
    assert.deepEqual([...browser.cookies], []);
    await signedOut();
    assert.equal(await refreshTokens(tokens.refreshToken), null);
  });

  void it("signs a deactivated person out at once", async () => {
    await deactivateAccount(admin, { id: memberId });
    await signedOut();
  });

  void it("ends the sign-ins from before a reset, though the account works again", async () => {
    await resetSignIn(admin, { id: memberId });
    await workerRound(openMailbox());
    assert.equal((await memberWith(EMAIL))?.active, true);
    await signedOut();
  });

  for (const [name, fault] of Object.entries({
    "answers 503": DOWN,
    "drops the connection": DROPPED,
    "limits the rate": BUSY,
  })) {
    void it(`neither admits nor redirects when Medplum ${name}`, async () => {
      medplum.interfere(fault);
      await unanswered();
      medplum.interfere(null);
      assert.equal((await requireRole("staff")).id, memberId, "the session outlived the outage");
    });
  }

  void it("neither admits nor redirects when the session store is silent", async () => {
    const restore = silence("sessions");
    await unanswered();
    restore();
    assert.equal((await requireRole("staff")).id, memberId);
  });
});

void describe("route handlers in an outage", () => {
  void it("answer 503 and run nothing", async () => {
    medplum.interfere(DOWN);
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
          cookie: [...browser.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
          ...extraHeaders,
        },
      }),
    );
  const passedOn = (response: Response) => response.headers.get("x-middleware-next") === "1";

  void it("passes a live session on, and lets nobody keep the answer", async () => {
    const response = await ask("/admin");
    assert.equal(passedOn(response), true);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/u);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  });

  void it("sends a visitor without a session to sign-in", async () => {
    forgetBrowser();
    const response = await ask("/admin");
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), `${ORIGIN}/admin/login`);
  });

  void it("says that a session has ended, and clears its cookie", async () => {
    const cookies = new Map(browser.cookies);
    await endSession();
    for (const [name, value] of cookies) browser.cookies.set(name, value);
    const response = await ask("/admin/schedule");
    assert.equal(response.headers.get("location"), `${ORIGIN}/admin/login?auth=ended`);
    assert.equal(response.cookies.getAll().at(0)?.value, "");
  });

  void it("answers an outage itself, and clears no cookie", async () => {
    silence("sessions");
    const page = await ask("/admin/schedule");
    assert.equal(page.headers.get("x-middleware-rewrite"), `${ORIGIN}/admin/unavailable`);
    assert.equal(passedOn(page), false);
    assert.deepEqual(page.cookies.getAll(), []);

    const post = await ask("/admin/schedule", "POST");
    assert.equal(post.status, 503);
    assert.equal(passedOn(post), false);
  });

  void it("gives every page a nonce of its own, in its policy and to what renders it", async () => {
    const live = [await ask("/admin"), await ask("/admin", "GET", { "x-nonce": "from-outside" })];
    silence("sessions");
    const pages = [...live, await ask("/admin/schedule"), await ask("/admin/unavailable")];
    const nonces = pages.map((page) => {
      const policy = page.headers.get("content-security-policy") ?? "";
      const nonce = page.headers.get("x-middleware-request-x-nonce") ?? "";
      assert.ok(policy.includes(`script-src 'nonce-${nonce}' 'strict-dynamic';`));
      assert.equal(page.headers.get("x-middleware-request-content-security-policy"), policy);
      return nonce;
    });
    assert.equal(new Set(nonces).size, pages.length);
    assert.ok(nonces.every((nonce) => Buffer.from(nonce, "base64").length === 16));
  });

  void it("passes a Server Action through then, to its own check", async () => {
    silence("sessions");
    const action = await ask("/admin/schedule", "POST", { "next-action": "act_123" });
    assert.equal(passedOn(action), true);
    assert.deepEqual(action.cookies.getAll(), []);
  });

  void it("opens the outage page and every way to sign in without a check", async () => {
    silence("sessions");
    for (const path of [
      "/admin/unavailable",
      "/admin/login",
      "/admin/login/verify",
      "/admin/forgot-password",
      "/admin/auth/confirm",
      "/admin/set-password",
    ]) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.equal(passedOn(await ask(path)), true, path);
    }
  });
});

void describe("nullWhenUnavailable", () => {
  void it("hides only an outage", () => {
    assert.equal(nullWhenUnavailable(new PortalUnavailableError()), null);
    const refusal = new PortalAuthorizationError(401);
    assert.throws(() => nullWhenUnavailable(refusal), refusal);
  });
});
