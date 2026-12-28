import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { admitAdministrator } from "@/domains/staff/server/operator-access";
import { completeOnboarding } from "@/domains/staff/server/own-account";
import { openSetupLink } from "@/domains/staff/server/setup-links";
import { setPassword } from "@/platform/session/identity-provider";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";
import {
  enrollAndSignIn,
  memberWith,
  openMailbox,
  passwordStep,
  workerRound,
} from "../../support/staff";
import type { Mailbox } from "../../support/staff";

/* The operator's way to a practice's first administrator, and back to its only one. It must not
   become a way around the administrators a practice has. */

const FIRST = { email: "avery.first@mock.com", displayName: "Avery First" };
const PASSWORD = "a fictional pass phrase 27";
const NEXT_PASSWORD = "another fictional phrase 28";

void describe("an administrator the operator lets in", () => {
  let medplum: TestMedplum;
  let mailbox: Mailbox;

  beforeEach(async () => {
    medplum = await startMedplum();
    mailbox = openMailbox();
  });

  /** Follows the link that was mailed last, and sets up a password and an authenticator. */
  const setUp = async (type: PasswordAuthFlow, password: string) => {
    const link = mailbox.lastLink();
    assert.equal(link.type, type);
    const opened = await openSetupLink(type, link.token);
    assert.ok(opened, "the mailed link opens");
    assert.equal(await setPassword(opened.grant, password), true);
    const { tokens } = await enrollAndSignIn(FIRST.email, password);
    return tokens.memberId;
  };
  /** The first administrator, with everything set up. */
  const settled = async () => {
    assert.deepEqual(await admitAdministrator(FIRST), { ok: true, applied: false });
    await workerRound(mailbox);
    const id = await setUp("invite", PASSWORD);
    assert.equal(await completeOnboarding(id), "done");
    return id;
  };

  void it("is invited like everybody else when the practice has none", async () => {
    const id = await settled();
    const member = await memberWith(FIRST.email);
    assert.equal(member?.id, id);
    assert.equal(member.role, "admin");
    assert.equal(member.access.active, true);
  });

  void it("is not invited twice while the first invite is open", async () => {
    await admitAdministrator(FIRST);
    assert.deepEqual(await admitAdministrator(FIRST), { ok: false, code: "conflict" });
  });

  void it("starts over after losing the only authenticator there was", async () => {
    const id = await settled();
    assert.deepEqual(await admitAdministrator(FIRST), { ok: true, applied: true });
    await workerRound(mailbox);
    // The old password leads nowhere, and the old authenticator is gone with it.
    const { step } = await passwordStep(FIRST.email, PASSWORD);
    assert.equal(step.kind, "refused");
    assert.equal(await setUp("recovery", NEXT_PASSWORD), id);
  });

  void it("is refused where an administrator could do it", async () => {
    await medplum.staff("admin", "Alex Example");
    assert.deepEqual(await admitAdministrator(FIRST), { ok: false, code: "forbidden" });
    assert.equal(await memberWith(FIRST.email), null);
  });
});
