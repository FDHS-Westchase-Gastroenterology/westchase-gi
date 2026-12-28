import assert from "node:assert/strict";
import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { beforeEach, describe, it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import type { AppointmentCommandInput } from "@/domains/scheduling/contract/commands";
import { schedulingCommandOutcomeSchema } from "@/domains/scheduling/contract/commands";

import type { Assignment } from "../support/other-process";
import { addPatient, addProvider, addType, bookingOf, startPractice } from "../support/practice";
import type { TestPractice } from "../support/practice";

/* The portal runs on more than one server, and a server can go away in the middle of a command.
   What keeps two of them from booking the same time is the practice revision on the Medplum
   server and nothing in a process, so these commands are sent by processes of their own. */
if (process.env.MEDPLUM_TEST_BASE_URL === undefined) {
  throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
}

const PROGRAM = fileURLToPath(new URL("../support/other-process.ts", import.meta.url));
const LOADER = new URL("../register.mjs", import.meta.url).href;

/** Another server of the portal, once it is ready to work. */
async function startProcess(): Promise<ChildProcess> {
  const child = fork(PROGRAM, {
    execArgv: ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", LOADER],
  });
  await once(child, "message");
  return child;
}

void describe("several servers of the portal", () => {
  let practice: TestPractice;
  let bookingFor: (patientId: string) => Promise<AppointmentCommandInput["command"]>;

  beforeEach(async () => {
    practice = await startPractice();
    const appointmentTypeId = await addType(practice);
    const providerId = await addProvider(practice, practice.tampaId);
    bookingFor = async (patientId) =>
      bookingOf(practice, {
        patientId,
        providerId,
        locationId: practice.tampaId,
        appointmentTypeId,
        time: "09:00",
      });
  });

  const assign = (input: AppointmentCommandInput): Assignment => ({
    now: Date.now(),
    actor: practice.admin,
    input,
  });
  const answerOf = async (child: ChildProcess, input: AppointmentCommandInput) => {
    const answered = once(child, "message");
    child.send(assign(input));
    return z
      .tuple([schedulingCommandOutcomeSchema])
      .rest(z.unknown())
      .parse(await answered)[0];
  };
  const visits = async () => practice.medplum.records.all("Appointment");

  void it("give one time to one of the people who want it", async () => {
    const people = await Promise.all(
      ["Pat", "Sam", "Kim", "Lee"].map(async (name) => addPatient(practice, `${name} Example`)),
    );
    const bookings = await Promise.all(people.map(bookingFor));
    const processes = await Promise.all(bookings.map(startProcess));
    const answers = await Promise.all(
      bookings.map(async (command, index) =>
        answerOf(processes[index], { idempotencyKey: randomUUID(), command }),
      ),
    );
    assert.equal(answers.filter(({ ok }) => ok).length, 1);
    const refused = answers.flatMap((answer) => (answer.ok ? [] : [answer.code]));
    assert.deepEqual(refused, ["provider_conflict", "provider_conflict", "provider_conflict"]);
    assert.equal((await visits()).length, 1);
  });

  void it("carry out one command once, however many of them are asked", async () => {
    const command = await bookingFor(await addPatient(practice));
    const input = { idempotencyKey: randomUUID(), command };
    const processes = await Promise.all(["one", "two", "three"].map(startProcess));
    const answers = await Promise.all(processes.map(async (child) => answerOf(child, input)));
    assert.equal(answers[0].ok, true);
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.equal((await visits()).length, 1);
    // And one that was started afterwards, which knows nothing but the command.
    assert.deepEqual(await answerOf(await startProcess(), input), answers[0]);
  });

  void it("finish what one of them was doing when it was killed", async () => {
    const command = await bookingFor(await addPatient(practice));
    const input = { idempotencyKey: randomUUID(), command };
    const killed = await startProcess();
    killed.send(assign(input));
    const deadline = performance.now() + 10_000;
    // The moment the visit is there is the worst one to stop at: nobody has been told.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    while ((await visits()).length === 0 && performance.now() < deadline) await pause(5);
    killed.kill("SIGKILL");
    const [visit, ...more] = await visits();
    assert.deepEqual(more, []);
    const answer = await answerOf(await startProcess(), input);
    assert.equal(answer.ok && answer.id, visit.id);
    assert.equal((await visits()).length, 1);
  });
});
