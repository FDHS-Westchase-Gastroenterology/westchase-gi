import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it, mock } from "node:test";

import {
  addRecipient,
  readRecipients,
  relabelRecipient,
  removeRecipient,
  sendTest,
  toggleRecipient,
} from "@/domains/notifications/server/recipients";
import { SYSTEM } from "@/platform/medplum/names";

import { openMailSink } from "../../support/mail-sink";
import type { MailSink } from "../../support/mail-sink";
import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";
import { silence } from "../../support/tables";

const DESK = "desk@mock.com";

let medplum: TestMedplum;
let admin: TestStaff;
let sink: MailSink;

const codeOf = (result: { ok: true } | { ok: false; code: string }) =>
  result.ok ? "ok" : result.code;

const add = async (email: string, more: { label?: string; active?: boolean } = {}) => {
  assert.equal(codeOf(await addRecipient(admin, { email, ...more })), "ok");
  const found = (await readRecipients()).find((recipient) => recipient.email === email);
  assert.ok(found !== undefined);
  return found.id;
};

async function actions() {
  const events = await medplum.records.all("AuditEvent", { type: `${SYSTEM.audit}|business` });
  return events
    .map((event) => event.subtype?.at(0)?.code ?? "")
    .toSorted((a, b) => a.localeCompare(b));
}

before(async () => {
  sink = await openMailSink();
});
after(async () => sink.close());

beforeEach(async () => {
  medplum = await startMedplum();
  admin = await medplum.staff("admin", "Alex Example");
  sink.messages.length = 0;
  sink.answers("accepts");
  mock.method(console, "error", () => {});
});

void describe("the notification list", () => {
  void it("takes an address, tells it so, and keeps it once", async () => {
    const added = await addRecipient(admin, { email: "Desk@Mock.com ", label: "Front desk" });
    assert.deepEqual(added, { ok: true, delivery: "accepted" });
    assert.deepEqual(
      (await readRecipients()).map(({ email, label, active }) => [email, label, active]),
      [[DESK, "Front desk", true]],
    );
    assert.deepEqual(
      sink.messages.map(({ to, purpose }) => [to, purpose]),
      [[DESK, "recipient_confirmation"]],
    );
    assert.equal(codeOf(await addRecipient(admin, { email: DESK })), "conflict");
    assert.equal(codeOf(await addRecipient(admin, { email: "not an address" })), "invalid");
    assert.equal(sink.messages.length, 1);
  });

  void it("keeps an address whose confirmation could not be sent", async () => {
    sink.answers("rejects");
    assert.deepEqual(await addRecipient(admin, { email: DESK }), { ok: true, delivery: "failed" });
    assert.equal((await readRecipients()).length, 1);
  });

  void it("pauses, renames and removes one address and leaves the others alone", async () => {
    const [desk, manager] = [await add(DESK), await add("manager@mock.com", { label: "Manager" })];
    assert.equal(codeOf(await toggleRecipient(admin, { recipientId: desk, active: false })), "ok");
    const relabeled = await relabelRecipient(admin, { recipientId: desk, label: " Lutz desk " });
    assert.equal(codeOf(relabeled), "ok");
    assert.deepEqual(await readRecipients(), [
      { id: desk, email: DESK, label: "Lutz desk", active: false },
      { id: manager, email: "manager@mock.com", label: "Manager", active: true },
    ]);
    assert.equal(codeOf(await removeRecipient(admin, { id: desk })), "ok");
    assert.deepEqual(
      (await readRecipients()).map(({ id }) => id),
      [manager],
    );
    const gone = [
      await removeRecipient(admin, { id: desk }),
      await toggleRecipient(admin, { recipientId: desk, active: true }),
      await relabelRecipient(admin, { recipientId: desk, label: null }),
    ];
    assert.deepEqual(
      gone.map((result) => codeOf(result)),
      ["not_found", "not_found", "not_found"],
    );
    assert.deepEqual(await actions(), [
      "recipients.add",
      "recipients.add",
      "recipients.label_update",
      "recipients.remove",
      "recipients.toggle",
    ]);
  });

  void it("keeps both of two changes made at the same moment", async () => {
    await Promise.all([
      addRecipient(admin, { email: DESK }),
      addRecipient(admin, { email: "manager@mock.com" }),
    ]);
    assert.equal((await readRecipients()).length, 2);
  });

  void it("is for administrators only, whatever the caller claims to be", async () => {
    const robin = await medplum.staff("staff");
    await assert.rejects(addRecipient(robin, { email: DESK }));
    // The signed-in session is old, and says something the account no longer is.
    const claimed = await addRecipient({ ...robin, role: "admin" }, { email: DESK });
    assert.equal(codeOf(claimed), "unavailable");
    assert.deepEqual(await readRecipients(), []);
    const [practice] = await (
      await medplum.readerAs("staff")
    )
      .all("Organization", {})
      .then(({ matches }) => matches);
    await add(DESK);
    assert.equal(practice.contact, undefined);
    const { matches } = await (await medplum.readerAs("staff")).all("Organization", {});
    assert.ok(!JSON.stringify(matches).includes(DESK));
  });
});

void describe("a test email", () => {
  void it("goes to every address that is on, or to the one that is named", async () => {
    const paused = await add("paused@mock.com", { active: false });
    assert.equal(codeOf(await sendTest(admin)), "none_on");
    await add(DESK);
    sink.messages.length = 0;
    assert.deepEqual(await sendTest(admin), { ok: true, recipientCount: 1, accepted: 1 });
    assert.deepEqual(await sendTest(admin, { recipientId: paused }), {
      ok: true,
      recipientCount: 1,
      accepted: 1,
    });
    assert.deepEqual(
      sink.messages.map(({ to }) => to),
      [DESK, "paused@mock.com"],
    );
    assert.ok(sink.messages.every(({ subject }) => subject.startsWith("[Test]")));
    assert.equal(codeOf(await sendTest(admin, { recipientId: randomUUID() })), "not_found");
  });

  void it("stops after three in ten minutes, for one administrator", async () => {
    await add(DESK);
    const codes = [];
    for (let send = 1; send <= 4; send += 1) {
      // The limit counts them in order.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      codes.push(codeOf(await sendTest(admin)));
    }
    assert.deepEqual(codes, ["ok", "ok", "ok", "limit"]);
    assert.equal(codeOf(await sendTest(await medplum.staff("admin"))), "ok");
  });

  void it("is not sent when it could not be counted or recorded", async () => {
    await add(DESK);
    sink.messages.length = 0;
    const restore = silence("rateLimits");
    assert.equal(codeOf(await sendTest(admin)), "unavailable");
    restore();
    medplum.interfere(async (request, forward) =>
      (await request.clone().text()).includes("recipients.test_send")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 400 })
        : forward(),
    );
    assert.equal(codeOf(await sendTest(admin)), "unavailable");
    assert.deepEqual(sink.messages, []);
  });
});
