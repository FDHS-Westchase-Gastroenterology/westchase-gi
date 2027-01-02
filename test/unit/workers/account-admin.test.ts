import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  changeRole,
  copySetupLink,
  deactivateAccount,
  inviteAccount,
  resendInvite,
  resetSignIn,
} from "@/domains/staff/server/management";
import {
  completeOnboarding,
  readAccount,
  requestPasswordReset,
} from "@/domains/staff/server/own-account";
import { openSetupLink } from "@/domains/staff/server/setup-links";
import type { Actor } from "@/platform/session/auth";
import { exchangeCode, proveFactor } from "@/platform/session/identity-provider";
import type { Member } from "@/platform/session/member";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";
import type { StaffRole } from "@/platform/session/roles";

import { totpCode } from "../../../medplum/local/totp";
import { guardAccounts } from "../../../workers/account-admin/changes";
import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";
import {
  enrollAndSignIn,
  memberWith,
  openMailbox,
  openMailedLink as openLink,
  passwordStep,
  workerRound,
} from "../../support/staff";
import type { Mailbox } from "../../support/staff";

/* Account changes from the portal's command to the account system and back, against a server that
   has both. A change that breaks off anywhere must be picked up again and must never leave someone
   able to do more than before. */

const NEW = "robin.new@mock.com";
const PASSWORD = "a fictional pass phrase 27";
const LATER = 60 * 60_000;

void describe("the account worker", () => {
  let medplum: TestMedplum;
  let admin: Actor;
  let mailbox: Mailbox;

  beforeEach(async () => {
    medplum = await startMedplum();
    admin = await medplum.staff("admin", "Avery Admin");
    mailbox = openMailbox();
  });

  const current = async (email = NEW): Promise<Member> => {
    const member = await memberWith(email);
    assert.ok(member, `${email} has an access record`);
    return member;
  };
  const membershipOf = async (memberId: string) => {
    const found = await medplum.records.all("ProjectMembership", {
      profile: `Practitioner/${memberId}`,
    });
    return found.at(0) ?? null;
  };
  const policyOf = async (memberId: string) => {
    const reference = (await membershipOf(memberId))?.accessPolicy?.reference;
    const policies = await medplum.records.all("AccessPolicy");
    return policies.find(({ id }) => `AccessPolicy/${id}` === reference)?.name;
  };
  const openMailedLink = async (type: PasswordAuthFlow, password = PASSWORD) =>
    openLink(mailbox, type, password);
  const invited = async (role: StaffRole = "staff") => {
    assert.deepEqual(await inviteAccount(admin, { email: NEW, role }), { ok: true });
    await workerRound(mailbox);
    return (await current()).id;
  };
  /** Somebody who was invited, set everything up and has signed in once. */
  const colleague = async (role: StaffRole = "staff") => {
    const id = await invited(role);
    await openMailedLink("invite");
    const { key } = await enrollAndSignIn(NEW, PASSWORD);
    assert.equal(await completeOnboarding(id), "done");
    mailbox.messages.length = 0;
    return { id, key };
  };

  void it("turns an invitation into an account that can do nothing until it is set up", async () => {
    assert.deepEqual(await inviteAccount(admin, { email: NEW, role: "staff" }), { ok: true });
    const invited = await current();
    assert.equal(invited.change?.kind, "invite");
    assert.equal(await membershipOf(invited.id), null);

    assert.deepEqual(await workerRound(mailbox), { settled: 1, waiting: 0 });

    const ready = await current();
    assert.equal(ready.change, null);
    assert.equal(ready.onboardedAt, null);
    assert.equal(ready.setupEmail?.state, "accepted");
    assert.equal(await policyOf(ready.id), "staff");
    assert.notEqual((await membershipOf(ready.id))?.admin, true);
    assert.equal(mailbox.messages.length, 1);
    assert.equal(mailbox.messages.at(0)?.to, NEW);
    assert.equal(mailbox.messages.at(0)?.purpose, "staff_invite");
    assert.deepEqual(await workerRound(mailbox), { settled: 0, waiting: 0 });

    await openMailedLink("invite");
    const { tokens } = await enrollAndSignIn(NEW, PASSWORD);
    assert.equal(tokens.memberId, ready.id);
  });

  void it("sends a new link for an invitation, and the old one stops working", async () => {
    const id = await invited();
    const first = mailbox.lastLink();

    assert.deepEqual(await resendInvite(admin, { id }), { ok: true });
    assert.deepEqual(await resendInvite(admin, { id }), {
      ok: false,
      code: "conflict",
      error: "An earlier change to this account is still being carried out. Try again in a minute.",
    });
    await workerRound(mailbox);

    assert.equal(mailbox.messages.length, 2);
    assert.equal(await openSetupLink("invite", first.token), null);
    await openMailedLink("invite");
  });

  void it("gives an administrator the link to hand over, once each", async () => {
    const id = await invited();
    const copied = await copySetupLink(admin, { id });
    assert.ok(copied.ok);
    const token = new URLSearchParams(new URL(copied.url).hash.slice(1)).get("token");
    const opened = await openSetupLink("invite", token ?? "");
    assert.equal(opened?.memberId, id);
    assert.equal(await openSetupLink("invite", token ?? ""), null);
  });

  void it("removes the account of an invitation that is cancelled", async () => {
    const id = await invited();

    assert.deepEqual(await deactivateAccount(admin, { id }), { ok: true });
    assert.equal((await readAccount(id))?.active, false);
    await workerRound(mailbox);
    assert.equal(await membershipOf(id), null);

    // The address is free again, for a new account.
    assert.deepEqual(await inviteAccount(admin, { email: NEW, role: "admin" }), { ok: true });
    await workerRound(mailbox);
    const members = await medplum.records.all("ProjectMembership", {
      "profile-type": "Practitioner",
    });
    assert.equal(members.length, 1);
  });

  void it("takes an administrator's rights away at once, and gives them only when it is done", async () => {
    const { id } = await colleague();

    const raised = await changeRole(admin, { id, role: "admin" });
    assert.deepEqual(raised, { ok: true, applied: false });
    assert.equal((await current()).role, "staff");
    assert.equal((await current()).active, true);
    await workerRound(mailbox);
    assert.equal((await current()).role, "admin");
    assert.equal(await policyOf(id), "portal-administrator");

    const lowered = await changeRole(admin, { id, role: "staff" });
    assert.deepEqual(lowered, { ok: true, applied: true });
    assert.equal((await current()).role, "staff");
    assert.equal((await current()).active, false, "nobody uses an account between two roles");
    await workerRound(mailbox);
    assert.equal((await current()).active, true);
    assert.equal(await policyOf(id), "staff");
    assert.equal(mailbox.messages.length, 0);
  });

  void it("takes back a role that Medplum has not heard of", async () => {
    const { id } = await colleague();
    await changeRole(admin, { id, role: "admin" });
    const undone = await changeRole(admin, { id, role: "staff" });
    assert.deepEqual(undone, { ok: true, applied: true });
    const member = await current();
    assert.equal(member.change, null);
    assert.equal(member.active, true);
    assert.deepEqual(await workerRound(mailbox), { settled: 0, waiting: 0 });
  });

  void it("ends the access of a deactivated account, whatever else was going on", async () => {
    const { id } = await colleague();
    await changeRole(admin, { id, role: "admin" });
    assert.deepEqual(await deactivateAccount(admin, { id }), { ok: true });
    assert.equal((await current()).active, false);
    await workerRound(mailbox);
    const membership = await membershipOf(id);
    assert.equal(membership?.active, false);
    assert.equal((await current()).role, "staff");
    assert.equal((await passwordStep(NEW, PASSWORD)).step.kind, "refused");
  });

  void it("replaces a lost authenticator, and the password with it", async () => {
    const { id } = await colleague();
    assert.deepEqual(await resetSignIn(admin, { id }), { ok: true });
    assert.equal((await current()).active, false);

    assert.deepEqual(await workerRound(mailbox), { settled: 1, waiting: 0 });

    const member = await current();
    assert.equal(member.active, true);
    assert.equal(mailbox.messages.at(0)?.purpose, "password_reset");
    assert.equal((await passwordStep(NEW, PASSWORD)).step.kind, "refused");
    await openMailedLink("recovery", "another fictional phrase 28");
    // Medplum asks for a new authenticator, so the old one is worth nothing.
    await enrollAndSignIn(NEW, "another fictional phrase 28");
  });

  void it("mails a reset link to somebody who asks for one, and to nobody else", async () => {
    await requestPasswordReset(NEW);
    assert.deepEqual(await workerRound(mailbox), { settled: 0, waiting: 0 });
    await colleague();
    await requestPasswordReset(NEW);
    await requestPasswordReset(NEW);
    await workerRound(mailbox);
    assert.equal(mailbox.messages.length, 1);
    assert.equal((await current()).active, true);
    assert.equal((await passwordStep(NEW, PASSWORD)).step.kind, "code");
    await openMailedLink("recovery", "another fictional phrase 29");
    assert.equal((await passwordStep(NEW, PASSWORD)).step.kind, "refused");
  });

  void it("grants nothing for an administrator who has lost the right to ask", async () => {
    const second = await medplum.staff("admin", "Blair Admin");
    const { id } = await colleague();
    await changeRole(second, { id, role: "admin" });
    await inviteAccount(second, { email: "someone@mock.com", role: "staff" });
    await deactivateAccount(admin, { id: second.id });

    await workerRound(mailbox);

    assert.equal((await current()).role, "staff");
    assert.equal((await current()).change, null);
    assert.equal(await policyOf(id), "staff");
    const refused = await current("someone@mock.com");
    assert.equal(refused.active, false);
    assert.equal(await membershipOf(refused.id), null);
    assert.equal(mailbox.messages.length, 0);
  });

  void it("still takes rights away for an administrator who has left since", async () => {
    const second = await medplum.staff("admin", "Blair Admin");
    const { id } = await colleague("admin");
    await changeRole(second, { id, role: "staff" });
    await deactivateAccount(admin, { id: second.id });
    await workerRound(mailbox);
    assert.equal(await policyOf(id), "staff");
    assert.equal((await current()).active, true);
  });

  /* Lets the first so many requests of a round through, does the next one without anybody hearing
     the answer, and drops the rest, as when the process or the network ends there. */
  const breakAfter = (requests: number) => {
    let count = 0;
    medplum.interfere(async (_request, forward) => {
      count += 1;
      if (count > requests + 1) throw new TypeError("fetch failed");
      const response = await forward();
      if (count === requests + 1) throw new TypeError("fetch failed");
      return response;
    });
  };

  void it("finishes an invitation that broke off after any of its requests", async () => {
    for (let requests = 1; requests <= 40; requests += 1) {
      const email = `broken.${requests}@mock.com`;
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await inviteAccount(admin, { email, role: "staff" }), { ok: true });
      breakAfter(requests);
      const cut = await workerRound(mailbox).catch(() => null);
      medplum.interfere(null);
      await workerRound(mailbox, LATER);
      const member = await current(email);
      assert.equal(member.change, null, `after ${requests} requests nothing is left to do`);
      assert.equal(member.active, true);
      const users = await medplum.records.all("User", { email });
      assert.equal(users.length, 1, `after ${requests} requests there is one account`);
      assert.equal(await policyOf(member.id), "staff");
      if (cut?.settled === 1) return;
    }
    assert.fail("a round takes fewer requests than that");
  });

  void it("never lets a lowered role back in while the change is unfinished", async () => {
    const { id } = await colleague("admin");
    await changeRole(admin, { id, role: "staff" });
    medplum.interfere(async (request, forward) => {
      const response = await forward();
      if (request.url.includes("/admin/")) throw new TypeError("fetch failed");
      return response;
    });
    assert.deepEqual(await workerRound(mailbox), { settled: 0, waiting: 1 });
    medplum.interfere(null);
    assert.equal((await current()).active, false);
    assert.deepEqual(await workerRound(mailbox), { settled: 0, waiting: 1 }, "it waits its turn");
    assert.deepEqual(await workerRound(mailbox, LATER), { settled: 1, waiting: 0 });
    assert.equal((await current()).active, true);
    assert.equal(await policyOf(id), "staff");
  });

  void it("closes every account that no role's policy holds, and lets none of them in", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const { id, key } = await colleague();
    const other = await medplum.records.create({ resourceType: "AccessPolicy", name: "unknown" });
    const accessPolicy = { reference: `AccessPolicy/${other.id}` };
    const bindings = [
      { accessPolicy: undefined },
      { admin: true },
      { accessPolicy },
      { access: [{ policy: accessPolicy }] },
    ];
    for (const [round, binding] of bindings.entries()) {
      // Each binding is put on the same account, one after the other.
      /* react-doctor-disable-next-line react-doctor/async-await-in-loop */
      const membership = await membershipOf(id);
      assert.ok(membership);
      await medplum.records.update({ ...membership, active: true, ...binding });
      if (round === 0) {
        const { step, verifier } = await passwordStep(NEW, PASSWORD);
        assert.equal(step.kind, "code");
        const proven = await proveFactor(step.login, totpCode(key, Date.now() + 30_000));
        assert.equal(proven.kind, "granted");
        assert.equal(await exchangeCode(proven.code, verifier), null);
      }
      assert.equal(await guardAccounts(), 1);
      assert.equal((await membershipOf(id))?.active, false);
      assert.equal(await guardAccounts(), 0);
      await medplum.records.update({ ...membership, active: true });
      assert.equal(await guardAccounts(), 0);
    }
  });

  void it("records every change it made, without a name or an address", async () => {
    await colleague();
    const events = await medplum.records.all("AuditEvent");
    const outcomes = events.filter(
      ({ subtype }) => subtype?.at(0)?.code === "audit.external_outcome",
    );
    assert.equal(outcomes.length, 2);
    for (const event of outcomes) {
      assert.doesNotMatch(JSON.stringify(event), /mock\.com|robin/iu);
    }
  });

  void it("records setup-email failures, missing portal URL, throws, races, and omits names", async () => {
    // 1. Failed send records setupEmail.state === "failed" and uses intent-scoped key without PII.
    assert.deepEqual(await inviteAccount(admin, { email: NEW, role: "staff" }), { ok: true });
    const intentId = (await current()).change?.intent;
    assert.ok(intentId !== undefined);
    const seenKeys: string[] = [];
    const seenBodies: string[] = [];
    const failingBox: Mailbox = {
      ...mailbox,
      send: async (message) => {
        seenKeys.push(message.idempotencyKey);
        seenBodies.push(`${message.subject}\n${message.text}`);
        return Promise.resolve({
          status: "failed",
          provider: "test",
          reason: "rejected",
          providerStatusCode: 500,
        });
      },
    };
    assert.deepEqual(await workerRound(failingBox), { settled: 1, waiting: 0 });
    assert.equal((await current()).setupEmail?.state, "failed");
    assert.deepEqual(seenKeys, [`staff-setup/${intentId}`]);
    assert.doesNotMatch(seenBodies[0], /robin/iu);

    // 2. Missing PORTAL_BASE_URL leaves setupEmail failed without sending any mail.
    const savedBase = process.env.PORTAL_BASE_URL;
    delete process.env.PORTAL_BASE_URL;
    try {
      assert.deepEqual(await resendInvite(admin, { id: (await current()).id }), { ok: true });
      const before = mailbox.messages.length;
      assert.deepEqual(await workerRound(mailbox), { settled: 1, waiting: 0 });
      assert.equal(mailbox.messages.length, before);
      assert.equal((await current()).setupEmail?.state, "failed");
    } finally {
      process.env.PORTAL_BASE_URL = savedBase;
    }

    // 3. A throw during sendEmail is caught by the round and leaves setupEmail in "sending" (unconfirmed after 5 min).
    assert.deepEqual(await resendInvite(admin, { id: (await current()).id }), { ok: true });
    const throwingBox: Mailbox = {
      ...mailbox,
      send: async () => Promise.reject(new Error("socket closed")),
    };
    assert.deepEqual(await workerRound(throwingBox), { settled: 0, waiting: 1 });
    assert.equal((await current()).setupEmail?.state, "sending");

    // 4. In-flight deactivation while sendEmail runs does not overwrite the newer access state.
    const racing = "race.staff@mock.com";
    assert.deepEqual(await inviteAccount(admin, { email: racing, role: "staff" }), { ok: true });
    const raceId = (await current(racing)).id;
    const racingBox: Mailbox = {
      ...mailbox,
      send: async (message) => {
        assert.deepEqual(await deactivateAccount(admin, { id: raceId }), { ok: true });
        return mailbox.send(message);
      },
    };
    assert.deepEqual(await workerRound(racingBox), { settled: 1, waiting: 0 });
    const afterRace = await current(racing);
    assert.equal(afterRace.active, false);
    assert.equal(afterRace.setupEmail, null);
  });
});
