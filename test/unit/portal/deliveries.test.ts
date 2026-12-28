import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { countUndelivered, deliver, toDelivery } from "@/domains/notifications/server/deliveries";
import type { DeliveryRound } from "@/domains/notifications/server/deliveries";
import type { PortalEmailOutcome, SendPortalEmail } from "@/platform/email/email";
import { extInstant, isRecord } from "@/platform/medplum/fhir";
import { extensionUrl, RECORD } from "@/platform/medplum/names";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";
import { listRecipients, PATIENT, receiveRequest } from "../../support/requests";
import { openMailbox } from "../../support/staff";
import type { Mailbox } from "../../support/staff";

const MINUTE = 60_000;
const LINK = "https://portal.example.test/admin";

let medplum: TestMedplum;
let mailbox: Mailbox;

/** One round of sending, `minutes` from now by its own clock. */
const round = async (
  minutes = 0,
  sendEmail: SendPortalEmail = mailbox.send,
): Promise<DeliveryRound> =>
  deliver({ sendEmail, portalUrl: LINK, now: () => new Date(Date.now() + minutes * MINUTE) });

const failing =
  (reason: "rate_limited" | "rejected" | "timed_out"): SendPortalEmail =>
  async () => {
    const outcome: PortalEmailOutcome = {
      status: "failed",
      provider: "test",
      reason,
      providerStatusCode: null,
    };
    return Promise.resolve(outcome);
  };

async function deliveries() {
  const messages = await medplum.records.all("Communication");
  return messages.map((message) => toDelivery(message));
}
const states = async () => (await deliveries()).map(({ state }) => state).toSorted();

const troubleIn = async (minutes: number) =>
  countUndelivered(await medplum.readerAs("staff"), new Date(Date.now() + minutes * MINUTE));

beforeEach(async () => {
  medplum = await startMedplum();
  mailbox = openMailbox();
  await listRecipients(medplum, [
    { email: "desk@mock.com" },
    { email: "manager@mock.com" },
    { email: "paused@mock.com", active: false },
  ]);
  await receiveRequest(medplum);
});

void describe("the outbox", () => {
  void it("sends each address that is on one message, which names nobody", async () => {
    assert.deepEqual(await round(), { delivered: 2 });
    assert.deepEqual(mailbox.messages.map(({ to }) => to).toSorted(), [
      "desk@mock.com",
      "manager@mock.com",
    ]);
    const written = JSON.stringify(mailbox.messages);
    for (const word of [PATIENT.name, PATIENT.phone, PATIENT.email, PATIENT.message]) {
      assert.ok(!written.includes(word), "a message carried a patient detail");
    }
    assert.ok(mailbox.messages.every(({ text }) => text.includes(LINK)));
    assert.deepEqual(await round(), {});
    assert.equal(mailbox.messages.length, 2);
  });

  void it("sends a message once when two senders meet", async () => {
    const [here, there] = await Promise.all([round(), round()]);
    assert.equal((here.delivered ?? 0) + (there.delivered ?? 0), 2);
    assert.equal(mailbox.messages.length, 2);
    assert.deepEqual(await states(), ["delivered", "delivered"]);
  });

  void it("tries again later when the provider is busy, and gives up in the end", async () => {
    const busy = failing("rate_limited");
    assert.deepEqual(await round(0, busy), { retry_pending: 2 });
    assert.deepEqual(await round(0, busy), {});
    let clock = 0;
    for (const wait of [1, 5, 30]) {
      clock += wait + 1;
      // Each round depends on the state the last one left.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await round(clock, busy), { retry_pending: 2 });
    }
    clock += 121;
    assert.deepEqual(await round(clock, busy), { exhausted: 2 });
    assert.deepEqual(await round(clock + 10_000), {});
    assert.equal(mailbox.messages.length, 0);
  });

  void it("goes through once the provider is back", async () => {
    await round(0, failing("rate_limited"));
    assert.deepEqual(await round(2), { delivered: 2 });
    assert.deepEqual(
      (await deliveries()).map(({ attempts }) => attempts),
      [2, 2],
    );
  });

  void it("never repeats a send whose end nobody saw", async () => {
    assert.deepEqual(await round(0, failing("timed_out")), { unconfirmed: 2 });
    assert.deepEqual(await round(10_000), {});
    assert.equal(mailbox.messages.length, 0);
  });

  void it("calls a send unconfirmed when its sender is gone", async () => {
    const lost = deliver({
      portalUrl: LINK,
      sendEmail: async () => {
        // The server is killed right here: nothing after the send is written.
        medplum.interfere(async () => Promise.reject(new TypeError("fetch failed")));
        return mailbox.send({
          purpose: "appointment_notification",
          to: "",
          subject: "",
          text: "",
          idempotencyKey: "",
        });
      },
    });
    await assert.rejects(lost);
    medplum.interfere(null);
    const waiting = (await states()).filter((state) => state === "processing").length;
    assert.ok(waiting > 0);
    const sent = mailbox.messages.length;
    assert.equal((await round()).unconfirmed, undefined);
    assert.equal((await round(3)).unconfirmed, waiting);
    assert.ok(mailbox.messages.length <= sent + 2);
  });

  void it("drops what waits for an address that was taken off the list", async () => {
    await listRecipients(medplum, [{ email: "desk@mock.com" }]);
    assert.deepEqual(await round(), { cancelled: 1, delivered: 1 });
    assert.deepEqual(
      mailbox.messages.map(({ to }) => to),
      ["desk@mock.com"],
    );
  });

  void it("sends nothing while an operator holds writes, and everything after", async () => {
    const records = await medplum.records.all("Basic");
    const revision = records.find((record) => isRecord(record, RECORD.revision));
    assert.ok(revision);
    const extension = revision.extension ?? [];
    const mark = extInstant("writes-held-at", new Date().toISOString());
    const held = await medplum.records.update({ ...revision, extension: [...extension, ...mark] });
    await assert.rejects(round(), { kind: "unavailable" });
    assert.deepEqual(await states(), ["pending", "pending"]);
    await medplum.records.update({ ...held, extension });
    assert.deepEqual(await round(), { delivered: 2 });
  });

  void it("does not read a record it does not understand as sent", async () => {
    const [message] = await medplum.records.all("Communication");
    const extension = message.extension?.filter(
      ({ url }) => url !== extensionUrl("delivery-state"),
    );
    await medplum.records.damage({ ...message, extension });
    assert.equal(await troubleIn(0), null);
  });
});

void describe("the count Home shows", () => {
  void it("holds failed sends at once, and waiting ones after five minutes", async () => {
    assert.equal(await troubleIn(0), 0);
    assert.equal(await troubleIn(6), 2);
    await round(0, failing("rejected"));
    assert.equal(await troubleIn(0), 2);
  });

  void it("is empty once they went out, and forgets them after a day", async () => {
    await round();
    assert.equal(await troubleIn(6), 0);
    await receiveRequest(medplum);
    assert.equal(await troubleIn(6), 2);
    assert.equal(await troubleIn(25 * 60), 0);
  });
});
