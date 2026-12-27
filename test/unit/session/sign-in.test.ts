import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import type { Actor } from "@/platform/session/auth";

import { keyInSetupUri, totpCode } from "../../../medplum/local/totp";
import { browser, forgetBrowser } from "../../support/browser";
import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";
import { silence } from "../../support/tables";

/* Signing in and setting up an account from the browser's side: the portal opens only after a
   password and an authenticator, and no answer says more than the visitor may know. */

const { getSessionUser } = await import("@/platform/session/auth");
const { PortalUnavailableError } = await import("@/platform/session/availability");
const { keepProgress, readProgress } = await import("@/platform/session/progress");
const { deactivateAccount, inviteAccount } = await import("@/domains/staff/server/management");
const { openSetupLink } = await import("@/domains/staff/server/setup-links");
const { requestPasswordReset } = await import("@/domains/staff/server/own-account");
const { checkFactor, checkPassword, choosePassword, mayAskForReset } =
  await import("@/domains/staff/server/sign-in");
const { memberWith, openMailbox, workerRound } = await import("../../support/staff");

const EMAIL = "robin.new@mock.com";
const PASSWORD = "a fictional pass phrase 27";
const SECOND = "another fictional phrase 28";

let medplum: TestMedplum;
let admin: Actor;
let mailbox: ReturnType<typeof openMailbox>;

beforeEach(async () => {
  forgetBrowser();
  process.env.TRUSTED_PROXY_HOPS = "1";
  browser.headers.set("x-forwarded-for", "203.0.113.7");
  medplum = await startMedplum();
  admin = await medplum.staff("admin", "Avery Admin");
  mailbox = openMailbox();
});

const invite = async () => {
  await inviteAccount(admin, { email: EMAIL, role: "staff" });
  await workerRound(mailbox);
};

/** Opens the last mailed link the way the confirm screen does. */
const openLink = async () => {
  const { token, type } = mailbox.lastLink();
  const flow = type === "invite" ? "invite" : "recovery";
  const opened = await openSetupLink(flow, token);
  assert.ok(opened);
  await keepProgress({ kind: "password", flow, ...opened });
};

const choose = async (password: string) => {
  const progress = await readProgress();
  assert.equal(progress?.kind, "password");
  return choosePassword(progress, password);
};

const factor = async () => {
  const progress = await readProgress();
  assert.equal(progress?.kind, "factor");
  return progress;
};

/** Sets an account up as far as a signed-in browser, and returns the authenticator's key. */
const setUp = async () => {
  await invite();
  await openLink();
  assert.equal(await choose(PASSWORD), "factor");
  const progress = await factor();
  const key = keyInSetupUri(progress.setup?.uri ?? "");
  const outcome = await checkFactor(progress, totpCode(key));
  assert.equal(outcome.kind, "signed_in");
  return key;
};
/** The next code of an authenticator whose last one was just used. */
const nextCode = (key: string) => totpCode(key, Date.now() + 30_000);

void describe("setting up an account", () => {
  void it("leads from the mailed link through a password and an authenticator to the portal", async () => {
    await invite();
    await openLink();
    assert.equal(await getSessionUser(), null, "a link opens no portal");
    assert.equal(await choose(PASSWORD), "factor");
    assert.equal(await getSessionUser(), null, "a password opens no portal");
    const progress = await factor();
    assert.match(progress.setup?.image ?? "", /^data:image\/png/u);

    const outcome = await checkFactor(progress, totpCode(keyInSetupUri(progress.setup?.uri ?? "")));

    assert.deepEqual(outcome, { kind: "signed_in", pendingTour: "front_desk" });
    const user = await getSessionUser();
    assert.equal(user?.email, EMAIL);
    assert.ok(user.onboardedAt);
    assert.equal(await readProgress(), null);
    const rows = await medplum.records.all("Basic", { code: "member-state" });
    assert.equal(rows.length, 1, "the sign-in is on record");
  });

  void it("keeps the link open when Medplum does not take the password", async () => {
    await invite();
    await openLink();
    const leaked = process.env.MEDPLUM_TEST_BASE_URL === undefined ? "password1234" : "password";
    assert.equal(await choose(leaked), "refused");
    assert.equal(await choose(PASSWORD), "factor");
  });

  void it("stops at an invitation that was cancelled in the meantime", async () => {
    await invite();
    await openLink();
    const member = await memberWith(EMAIL);
    await deactivateAccount(admin, { id: member?.id ?? "" });
    assert.equal(await choose(PASSWORD), "invalid_link");
    assert.equal(await readProgress(), null);
  });

  void it("lets nobody in who is no longer on the staff, even with both factors", async () => {
    await invite();
    await openLink();
    await choose(PASSWORD);
    const progress = await factor();
    const member = await memberWith(EMAIL);
    await deactivateAccount(admin, { id: member?.id ?? "" });
    const outcome = await checkFactor(progress, totpCode(keyInSetupUri(progress.setup?.uri ?? "")));
    assert.deepEqual(outcome, { kind: "refused" });
    assert.equal(await getSessionUser(), null);
  });
});

void describe("signing in", () => {
  void it("asks for the authenticator after the password, and takes only its code", async () => {
    const key = await setUp();
    forgetBrowser();
    assert.equal(await checkPassword(EMAIL, PASSWORD), "factor");
    const progress = await factor();
    assert.equal(progress.setup, null, "an authenticator that exists is never shown again");
    const wrong = nextCode(key) === "000000" ? "111111" : "000000";
    assert.deepEqual(await checkFactor(progress, wrong), { kind: "wrong_code" });
    assert.equal(await getSessionUser(), null);
    assert.equal((await checkFactor(progress, nextCode(key))).kind, "signed_in");
    assert.equal((await getSessionUser())?.email, EMAIL);
  });

  void it("gives a wrong password and an unknown address the same answer", async () => {
    await setUp();
    forgetBrowser();
    assert.equal(await checkPassword(EMAIL, "not the pass phrase"), "refused");
    assert.equal(await checkPassword("nobody@mock.com", PASSWORD), "refused");
    assert.deepEqual([...browser.cookies], []);
  });

  void it("stops guessing at one account, and from one address", async () => {
    await setUp();
    forgetBrowser();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      browser.headers.set("x-forwarded-for", `203.0.113.${attempt + 10}`);
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.equal(await checkPassword(EMAIL, "not the pass phrase"), "refused");
    }
    assert.equal(await checkPassword(EMAIL, PASSWORD), "throttled", "even the right one waits");

    browser.headers.set("x-forwarded-for", "203.0.113.99");
    const answers: string[] = [];
    for (let attempt = 0; attempt < 31; attempt += 1) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      answers.push(await checkPassword(`guess.${attempt}@mock.com`, PASSWORD));
    }
    assert.equal(answers.at(29), "refused");
    assert.equal(answers.at(30), "throttled");
  });

  void it("lets no try through that cannot be counted", async () => {
    await setUp();
    silence("rateLimits");
    await assert.rejects(checkPassword(EMAIL, PASSWORD), PortalUnavailableError);
    await assert.rejects(mayAskForReset(EMAIL), PortalUnavailableError);
  });
});

void describe("a forgotten password", () => {
  void it("is replaced through a mailed link, and every sign-in from before is over", async () => {
    const key = await setUp();
    assert.ok(await getSessionUser());
    const signedIn = new Map(browser.cookies);

    await requestPasswordReset(EMAIL);
    await workerRound(mailbox);
    assert.equal(mailbox.lastLink().type, "recovery");
    browser.cookies.clear();
    await openLink();
    assert.equal(await choose(SECOND), "factor");
    const progress = await factor();
    assert.equal(progress.setup, null, "a password link does not replace the authenticator");
    assert.equal((await checkFactor(progress, nextCode(key))).kind, "signed_in");
    assert.ok(await getSessionUser());

    browser.cookies.clear();
    for (const [name, value] of signedIn) browser.cookies.set(name, value);
    assert.equal(await getSessionUser(), null);
  });
});
