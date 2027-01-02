import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";

import { SUBMISSION_FIELD } from "@/domains/requests/contract/intake";
import {
  consumeRequestReceipt,
  createRequest,
  issueSubmission,
  processIntake,
} from "@/domains/requests/server/intake";
import { toAnswers, toRequester } from "@/domains/requests/server/request-intake";

import { openMailSink } from "../../support/mail-sink";
import type { MailSink } from "../../support/mail-sink";
import { auditEvents, failing, isCommit, loseCommit, startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";
import { preserveEnv } from "../../support/process";
import {
  deliveries as readDeliveries,
  formWith,
  heldWork,
  listRecipients,
  PATIENT,
  storedRequests,
  visitor,
} from "../../support/requests";
import { silence } from "../../support/tables";

const DESK = "desk@mock.com";

let medplum: TestMedplum;
let sink: MailSink;
let logged: string[] = [];

const deliveries = async () => readDeliveries(medplum);
const send = async (form = formWith(), headers = visitor(), work = heldWork()) =>
  processIntake(form, headers, false, work.defer);

const keepEnv = preserveEnv();

before(async () => {
  sink = await openMailSink();
  keepEnv();
});
after(async () => sink.close());

beforeEach(async () => {
  medplum = await startMedplum();
  await listRecipients(medplum, [{ email: DESK }, { email: "paused@mock.com", active: false }]);
  sink.messages.length = 0;
  sink.answers("accepts");
  logged = [];
  mock.method(console, "error", (...parts: readonly unknown[]) => {
    logged.push(JSON.stringify(parts));
  });
});

afterEach(() => {
  mock.restoreAll();
  for (const detail of [PATIENT.name, PATIENT.phone, PATIENT.email, PATIENT.message, DESK]) {
    assert.ok(!logged.join("\n").includes(detail), "a log line carried a personal detail");
  }
});

void describe("a form sent from the website", () => {
  void it("commits, issues the receipt, and replies before any email goes out", async () => {
    const work = heldWork();
    const result = await processIntake(formWith(), visitor(), true, work.defer);
    assert.equal(result.status, 201);
    assert.deepEqual(result.response, { ok: true });
    assert.match(result.receiptToken ?? "", /^[\w-]{43}$/u);
    assert.equal(sink.tries(), 0);
    assert.deepEqual(
      (await deliveries()).map(({ state, destination }) => [state, destination]),
      [["pending", DESK]],
    );

    await work.run();
    assert.deepEqual(
      sink.messages.map(({ to, purpose }) => [to, purpose]),
      [[DESK, "appointment_notification"]],
    );
    assert.equal((await deliveries())[0].state, "delivered");
  });

  void it("keeps what was written apart from the work to do about it", async () => {
    assert.equal((await send()).status, 201);
    const [request] = await storedRequests(medplum);
    const [people, forms, events] = await Promise.all([
      medplum.records.all("Person"),
      medplum.records.all("QuestionnaireResponse"),
      auditEvents(medplum, "business"),
    ]);
    assert.deepEqual(
      people.map((person) => [person.id, toRequester(person)]),
      [[request.requesterId, { name: PATIENT.name, phone: PATIENT.phone, email: PATIENT.email }]],
    );
    assert.deepEqual(
      forms.map((form) => [form.id, toAnswers(form)]),
      [[request.answersId, { message: PATIENT.message, sourcePath: PATIENT.sourcePath }]],
    );
    assert.equal(request.work.state, "new");
    assert.equal(request.version, 1);
    assert.equal(request.activity, null);
    assert.equal(events.length, 1);
    // The person's words are in their own records and in no other.
    const others = JSON.stringify([
      request.task,
      events,
      await medplum.records.all("Basic"),
      await medplum.records.all("Communication"),
    ]);
    for (const word of [PATIENT.name, PATIENT.phone, PATIENT.email, PATIENT.message]) {
      assert.ok(!others.includes(word), "a personal detail left its record");
    }
  });

  void it("schedules nothing and reports no success when the commit fails", async () => {
    const work = heldWork();
    const result = await medplum.during(failing(isCommit, 400), async () =>
      processIntake(formWith(), visitor(), true, work.defer),
    );
    assert.deepEqual(result.response, { ok: false, code: "unavailable" });
    assert.equal(result.status, 503);
    assert.equal(result.receiptToken, undefined);
    assert.equal(work.tasks.length, 0);
    assert.deepEqual(await storedRequests(medplum), []);
  });

  void it("finds out about a lost answer instead of saving the form twice", async () => {
    const { fault, count } = loseCommit();
    assert.equal((await medplum.during(fault, send)).status, 201);
    assert.equal(count(), 1);
    assert.equal((await storedRequests(medplum)).length, 1);
  });

  void it("saves one request however often the same form is sent", async () => {
    const form = formWith();
    const answers = await Promise.all([send(form), send(form)]);
    assert.deepEqual(
      answers.map(({ status }) => status),
      [201, 201],
    );
    assert.equal((await send(form)).status, 201);
    assert.equal((await storedRequests(medplum)).length, 1);
    assert.equal((await deliveries()).length, 1);

    const changed = await send({ ...form, name: "Someone Else" });
    assert.deepEqual([changed.status, changed.response], [409, { ok: false, code: "conflict" }]);
    assert.equal((await storedRequests(medplum)).length, 1);
  });

  void it("takes no form that the server did not hand out, or that is a day old", async () => {
    const genuine = issueSubmission() ?? "";
    const old = issueSubmission(Date.now() - 25 * 60 * 60_000);
    for (const identity of [null, "", `${genuine.slice(0, -2)}xx`, old]) {
      // One address may only send a few, and each of these is refused before it is counted.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const result = await send(formWith({ [SUBMISSION_FIELD]: identity }));
      assert.deepEqual([result.status, result.response], [409, { ok: false, code: "expired" }]);
    }
    const form = formWith();
    process.env.INTAKE_SUBMISSION_KEY = "short";
    assert.deepEqual((await send(form)).response, { ok: false, code: "unavailable" });
    assert.deepEqual(await storedRequests(medplum), []);
  });

  void it("still takes a form handed out before its key was replaced", async () => {
    const form = formWith();
    process.env.INTAKE_SUBMISSION_RETIRED_KEYS = process.env.INTAKE_SUBMISSION_KEY;
    process.env.INTAKE_SUBMISSION_KEY = "fictional-replacement-key-0123456789abcdef";
    assert.equal((await send(form)).status, 201);
  });

  void it("answers a filled honeypot like a success, and saves nothing", async () => {
    const result = await processIntake(
      formWith({ company: "Fictional Bot Inc" }),
      visitor(),
      true,
      heldWork().defer,
    );
    assert.deepEqual([result.status, result.response], [200, { ok: true }]);
    assert.match(result.receiptToken ?? "", /^[\w-]{43}$/u);
    assert.deepEqual(await storedRequests(medplum), []);
  });

  void it("names the fields it cannot take", async () => {
    const result = await send(formWith({ name: " ", phone: "555-01" }));
    assert.equal(result.status, 400);
    assert.deepEqual(result.response, {
      ok: false,
      code: "validation",
      fieldErrors: { name: "name_required", phone: "phone_invalid" },
    });
  });

  void it("takes five forms from one address in ten minutes, and none it cannot count", async () => {
    const address = visitor();
    for (let form = 1; form <= 5; form += 1) {
      // The limit counts in the order they arrive.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.equal((await send(formWith(), address)).status, 201);
    }
    assert.deepEqual((await send(formWith(), address)).response, {
      ok: false,
      code: "rate_limited",
    });
    assert.equal((await send(formWith(), visitor())).status, 201);
    silence("rateLimits");
    const uncounted = await send(formWith(), visitor());
    assert.deepEqual(
      [uncounted.status, uncounted.response],
      [503, { ok: false, code: "unavailable" }],
    );
  });
});

void describe("the emails about a new request", () => {
  const ends = [
    ["rejects", "failed"],
    ["breaks", "unconfirmed"],
    ["hangs up", "unconfirmed"],
    ["throttles", "retry_pending"],
  ] as const;
  for (const [how, state] of ends) {
    void it(`are ${state.replace("_", " ")} when the provider ${how}`, async () => {
      sink.answers(how);
      const work = heldWork();
      assert.equal((await send(formWith(), visitor(), work)).status, 201);
      const before = sink.tries();
      await work.run();
      assert.equal((await deliveries())[0].state, state);
      assert.equal(sink.tries(), before + 1);
      assert.ok(logged.length > 0);
    });
  }

  void it("keep an error of theirs out of the reply and out of Next's log", async () => {
    const work = heldWork();
    assert.equal((await send(formWith(), visitor(), work)).status, 201);
    medplum.interfere(async () => {
      await Promise.resolve();
      throw new Error(PATIENT.name);
    });
    await assert.doesNotReject(work.run());
    assert.match(logged.join("\n"), /notification fan-out failed/u);
  });

  void it("wait for the worker when their sending cannot be scheduled", async () => {
    const result = await processIntake(formWith(), visitor(), false, () => {
      throw new Error("outside a request scope");
    });
    assert.equal(result.status, 201);
    assert.equal((await deliveries())[0].state, "pending");
    assert.match(logged.join("\n"), /notification scheduling failed/u);
  });

  void it("go out once per request however often their work runs", async () => {
    const work = heldWork();
    const answers = await Promise.all([
      send(formWith(), visitor(), work),
      send(formWith(), visitor(), work),
    ]);
    assert.deepEqual(
      answers.map(({ status }) => status),
      [201, 201],
    );
    await work.run();
    await work.run();
    assert.equal(sink.messages.length, 2);
    assert.equal(new Set(sink.messages.map(({ key }) => key)).size, 2);
  });
});

void describe("the confirmation page of a form sent without scripts", () => {
  void it("opens once, in the language the form was in", async () => {
    const work = heldWork();
    const sent = async () => {
      const { receiptToken } = await processIntake(formWith(), visitor(), true, work.defer);
      return receiptToken ?? "";
    };
    const token = await sent();
    assert.equal(await consumeRequestReceipt(token, "en"), true);
    assert.equal(await consumeRequestReceipt(token, "en"), false);
    assert.equal(await consumeRequestReceipt(await sent(), "es"), false);
    assert.equal(await consumeRequestReceipt("not-a-token", "en"), false);

    // Silenced confirmations store still accepts intake (no receipt token) and rejects consume.
    silence("confirmations");
    const silent = await processIntake(formWith(), visitor(), true, work.defer);
    assert.deepEqual(
      [silent.status, silent.response, silent.receiptToken],
      [201, { ok: true }, undefined],
    );
    assert.equal(await consumeRequestReceipt(token, "en"), false);
  });
});

void describe("a request taken by staff", () => {
  void it("replays exact retries, rejects payload mismatches, and refuses inactive staff", async () => {
    const staff = await medplum.staff("staff", "Robin Example");
    const key = randomUUID();
    const request = {
      name: PATIENT.name,
      phone: PATIENT.phone,
      email: PATIENT.email,
      message: PATIENT.message,
      location: PATIENT.location,
      time: PATIENT.time,
    };
    const first = await createRequest(staff, { idempotencyKey: key, request });
    assert.ok(first.ok);
    const replay = await createRequest(staff, { idempotencyKey: key, request });
    assert.deepEqual(replay, first);
    const conflict = await createRequest(staff, {
      idempotencyKey: key,
      request: { ...request, name: "Someone Else" },
    });
    assert.deepEqual(conflict, { ok: false, code: "conflict" });

    // Inactive staff cannot create a staff request.
    const [role] = await medplum.records.all("PractitionerRole", {
      practitioner: `Practitioner/${staff.id}`,
    });
    await medplum.records.update({ ...role, active: false });
    const inactive = await createRequest(staff, { idempotencyKey: randomUUID(), request });
    assert.deepEqual(inactive, { ok: false, code: "unavailable" });
  });
});
