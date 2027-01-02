import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, describe, it } from "node:test";

import { browser, forgetBrowser } from "../../support/browser";

// Provide next/navigation and next/server shims before importing sign-in actions.
class RedirectSignal extends Error {
  readonly target: string;
  constructor(target: string) {
    super(`redirect:${target}`);
    this.target = target;
  }
}

Object.assign(globalThis, {
  testRedirect(target: string): never {
    throw new RedirectSignal(target);
  },
  testAfter(fn: () => Promise<void>) {
    void fn();
  },
});

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier === "next/navigation") {
      return {
        url: `data:text/javascript,${encodeURIComponent("export const redirect = (target) => globalThis.testRedirect(target);")}`,
        shortCircuit: true,
      };
    }
    if (specifier === "next/server") {
      return {
        url: `data:text/javascript,${encodeURIComponent("export const after = (fn) => globalThis.testAfter(fn);")}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { changeRole, copySetupLink, deactivateAccount, inviteAccount, resendInvite, resetSignIn } =
  await import("@/domains/staff/server/management");
const { recordSignIn, setStaffTour } = await import("@/domains/staff/server/own-account");
const { issueSetupLink, keepGrant } = await import("@/domains/staff/server/setup-links");
const { readStaffList } = await import("@/domains/staff/server/staff-list");
const { confirmAuthLinkAction, recoverPasswordAction, verifyFactorAction } =
  await import("@/domains/staff/sign-in-actions");
const { connectAs } = await import("@/platform/medplum/clients");
const { FhirReader } = await import("@/platform/medplum/search");
const { accessStateOf, readMember, toStaffAccess } = await import("@/platform/session/member");
const { lastSignInIn, readMemberState, toursIn } = await import("@/platform/session/member-state");
const { parsePasswordAuthFlow } = await import("@/platform/session/password-flow");
const { keepProgress } = await import("@/platform/session/progress");

const { failing, startMedplum } = await import("../../support/medplum");
const { memberWith } = await import("../../support/staff");

const formOf = (entries: Readonly<Record<string, string>>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(entries)) form.set(k, v);
  return form;
};

void describe("staff list, member state, management guards, and sign-in actions", () => {
  let medplum: Awaited<ReturnType<typeof startMedplum>>;
  let admin: Awaited<ReturnType<typeof medplum.staff>>;
  let staff: Awaited<ReturnType<typeof medplum.staff>>;

  beforeEach(async () => {
    forgetBrowser();
    medplum = await startMedplum();
    admin = await medplum.staff("admin", "Avery Admin");
    staff = await medplum.staff("staff", "Robin Staff");
  });

  void it("sorts staff, derives all setupEmail states, and surfaces signInReadFailed", async () => {
    const reader = await medplum.readerAs("portal-administrator");
    const now = Date.parse("2027-02-01T12:00:00Z");
    await recordSignIn(staff.id);
    assert.deepEqual(await inviteAccount(admin, { email: "zoe.pending@mock.com", role: "staff" }), {
      ok: true,
    });
    const pending = await memberWith("zoe.pending@mock.com");
    assert.ok(pending);

    // Queued while invite change is still open.
    const first = await readStaffList(reader, now);
    assert.equal(first.signInReadFailed, false);
    assert.deepEqual(
      first.staff.map((m) => [m.displayName, m.setupEmail, m.changing]),
      [
        ["Avery Admin", null, false],
        ["Robin Staff", null, false],
        ["zoe.pending", "queued", true],
      ],
    );
    assert.ok(first.staff.find((m) => m.id === staff.id)?.lastSignInAt !== null);

    // Exercise accepted, failed, sending (<5m queued), sending (>5m unconfirmed), and password-reset (changing: false).
    const writeAccess = async (
      setupEmail: { readonly state: "accepted" | "failed" | "sending"; readonly at: string } | null,
      change: ReturnType<typeof accessStateOf>["change"] = null,
    ) => {
      const m = await readMember(reader, pending.id);
      assert.ok(m);
      const { id, meta } = m.access;
      await medplum.records.update({
        ...toStaffAccess(m.id, { ...accessStateOf(m), change, setupEmail }, m.access),
        id,
        meta,
      });
    };

    await writeAccess({ state: "accepted", at: "2027-02-01T11:58:00Z" });
    assert.equal(
      (await readStaffList(reader, now)).staff.find((m) => m.id === pending.id)?.setupEmail,
      "sent",
    );
    await writeAccess({ state: "failed", at: "2027-02-01T11:58:00Z" });
    assert.equal(
      (await readStaffList(reader, now)).staff.find((m) => m.id === pending.id)?.setupEmail,
      "failed",
    );
    await writeAccess({ state: "sending", at: "2027-02-01T11:58:00Z" });
    assert.equal(
      (await readStaffList(reader, now)).staff.find((m) => m.id === pending.id)?.setupEmail,
      "queued",
    );
    await writeAccess({ state: "sending", at: "2027-02-01T11:50:00Z" });
    assert.equal(
      (await readStaffList(reader, now)).staff.find((m) => m.id === pending.id)?.setupEmail,
      "unconfirmed",
    );
    await writeAccess(null, { kind: "password-reset", intent: "intent-1", role: null });
    assert.equal(
      (await readStaffList(reader, now)).staff.find((m) => m.id === pending.id)?.changing,
      false,
    );

    // Member-state read outage reports signInReadFailed without failing the staff list.
    medplum.interfere(failing(({ url }) => url.includes("/Basic")));
    const degraded = await readStaffList(reader, now);
    assert.equal(degraded.signInReadFailed, true);
    assert.equal(degraded.staff.length, 3);
  });

  void it("preserves lastSignInAt and tours together on Basic member state", async () => {
    const reader = new FhirReader(await connectAs("members"));
    await recordSignIn(staff.id);
    const before = await readMemberState(reader, staff.id);
    assert.ok(lastSignInIn(before) !== null);

    assert.equal(await setStaffTour(staff, { tour: "front_desk", status: "pending" }), "done");
    // Same status is an idempotent no-op.
    assert.equal(await setStaffTour(staff, { tour: "front_desk", status: "pending" }), "done");
    assert.equal(await setStaffTour(staff, { tour: "front_desk", status: "finished" }), "done");
    // Staff cannot start an admin-only tour.
    assert.equal(await setStaffTour(staff, { tour: "admin", status: "pending" }), "refused");

    const after = await readMemberState(reader, staff.id);
    assert.equal(lastSignInIn(after), lastSignInIn(before));
    assert.deepEqual(
      toursIn(after).map(({ tour, status }) => [tour, status]),
      [["front_desk", "finished"]],
    );
  });

  void it("enforces self-protection and state guards in staff management", async () => {
    assert.equal((await deactivateAccount(admin, { id: admin.id })).ok, false);
    assert.equal((await changeRole(admin, { id: admin.id, role: "staff" })).ok, false);
    assert.equal((await resetSignIn(admin, { id: admin.id })).ok, false);
    const resendOnboarded = await resendInvite(admin, { id: staff.id });
    assert.equal(resendOnboarded.ok, false);
    assert.equal(resendOnboarded.code, "invalid");

    assert.deepEqual(await inviteAccount(admin, { email: "busy@mock.com", role: "staff" }), {
      ok: true,
    });
    const busy = await memberWith("busy@mock.com");
    assert.ok(busy);
    // While no setupEmail has been sent yet, copySetupLink reports not_found.
    const linkBeforeAccount = await copySetupLink(admin, { id: busy.id });
    assert.equal(linkBeforeAccount.ok, false);
    assert.equal(linkBeforeAccount.code, "not_found");
    // When setupEmail exists and another change is still in flight, copySetupLink reports conflict.
    const { id: accessId, meta } = busy.access;
    await medplum.records.update({
      ...toStaffAccess(
        busy.id,
        {
          ...accessStateOf(busy),
          setupEmail: { state: "accepted", at: "2027-02-01T11:58:00Z" },
        },
        busy.access,
      ),
      id: accessId,
      meta,
    });
    const linkWhileBusy = await copySetupLink(admin, { id: busy.id });
    assert.equal(linkWhileBusy.ok, false);
    assert.equal(linkWhileBusy.code, "conflict");
  });

  void it("validates passwords before redeeming one-time recovery tokens and guards short tokens/codes", async () => {
    assert.equal(parsePasswordAuthFlow("invite"), "invite");
    assert.equal(parsePasswordAuthFlow("recovery"), "recovery");
    assert.equal(parsePasswordAuthFlow("other"), null);

    await keepGrant(staff.id, "recovery", { id: "g-rec", secret: "s-rec" });
    const link = await issueSetupLink(staff.id);
    assert.ok(link !== null);
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token") ?? "";
    assert.ok(token.length >= 20);

    // Invalid password MUST fail before redeeming the one-time recovery token.
    const shortPw = await recoverPasswordAction(
      null,
      formOf({ token, password: "short", passwordConfirmation: "short" }),
    );
    assert.deepEqual([shortPw.code, shortPw.changeCommitted], ["invalid_password", false]);
    const mismatch = await recoverPasswordAction(
      null,
      formOf({
        token,
        password: "long enough password 1",
        passwordConfirmation: "long enough password 2",
      }),
    );
    assert.deepEqual([mismatch.code, mismatch.changeCommitted], ["invalid_password", false]);
    const tooLong = "x".repeat(1025);
    const overMax = await recoverPasswordAction(
      null,
      formOf({ token, password: tooLong, passwordConfirmation: tooLong }),
    );
    assert.deepEqual([overMax.code, overMax.changeCommitted], ["refused", false]);

    // Token is STILL unspent and valid after those validation refusals!
    const { openSetupLink } = await import("@/domains/staff/server/setup-links");
    assert.notEqual(await openSetupLink("recovery", token), null);

    // Confirm link rejects tokens under 20 chars without touching store.
    const shortLink = await confirmAuthLinkAction(null, formOf({ token: "too-short" }));
    assert.equal(shortLink.code, "invalid_link");

    // Factor verification strips whitespace and refuses non-6-digit codes.
    await keepProgress({
      kind: "factor",
      login: "login-1",
      verifier: "v-1",
      setup: null,
    });
    assert.ok(browser.cookies.size > 0);
    const badCode = await verifyFactorAction(null, formOf({ code: " 12 34 " }));
    assert.deepEqual([badCode.code, badCode.over], ["wrong_code", false]);
  });
});
