import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { AUDIT_ACTIONS } from "@/domains/activity/contract/audit-actions";
import { readActivity } from "@/domains/activity/server/activity";
import { readTechnicalRecord } from "@/domains/activity/server/technical-record";
import {
  cancelInvitation,
  checkChanges,
  getMaintainerAccessModel,
  revokeAccess,
  sendInvitation,
} from "@/domains/website/server/maintainers";
import type { FhirReader } from "@/platform/medplum/search";
import type { Actor } from "@/platform/session/auth";

import { seedScheduling } from "../../../medplum/seeds/practice";
import { openGitHub, PATHS } from "../../support/github";
import type { FakeGitHub } from "../../support/github";
import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";

/* Changes to who can change the website, from the button to GitHub's own list. GitHub is outside
   every transaction, so each one is written down before it is asked for, asked for once, and only
   closed by what GitHub lists. */

const ANN = { userId: 7 };
const BOB = { invitationId: 80 };
const CLEO = { username: "cleo" };

const isCommit = (sent: Request) =>
  sent.method === "POST" && /^\/fhir\/R4\/?$/u.test(new URL(sent.url).pathname);

void describe("who can change the website", () => {
  let medplum: TestMedplum;
  let github: FakeGitHub;
  let admin: TestStaff;
  let reader: FhirReader;

  beforeEach(async () => {
    medplum = await startMedplum();
    admin = await medplum.staff("admin", "Avery Admin");
    reader = await medplum.readerAs("portal-administrator");
    github = openGitHub();
  });
  afterEach(() => {
    github.close();
    medplum.interfere(null);
    mock.timers.reset();
  });

  /** Once nobody is waiting for an answer to a change any more. */
  const minutesLater = () => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() + 3 * 60_000 });
  };
  const outside = async () => {
    const page = await readTechnicalRecord(admin, 1, reader);
    assert.ok(page.ok);
    return page.entries.flatMap(({ action, actor, outside: change }) =>
      change === null ? [] : [{ action, actor, ...change }],
    );
  };
  const unconfirmed = async () =>
    (await getMaintainerAccessModel(admin, reader)).unconfirmed.map(
      ({ operation, login }) => `${operation} ${login}`,
    );

  void it("asks GitHub once and records who asked, for whom, and how it ended", async () => {
    assert.deepEqual(await sendInvitation(admin, CLEO, reader), { ok: true });
    assert.deepEqual(await cancelInvitation(admin, BOB, reader), { ok: true });
    assert.deepEqual(await revokeAccess(admin, ANN, reader), { ok: true });
    assert.deepEqual(github.changes, [
      "PUT /collaborators/cleo",
      "DELETE /invitations/80",
      "DELETE /collaborators/ann",
    ]);

    const actor = "Avery Admin";
    const outcome = "succeeded";
    assert.deepEqual(await outside(), [
      { action: AUDIT_ACTIONS.MAINTAINERS_REVOKE, actor, target: "ann", outcome },
      { action: AUDIT_ACTIONS.MAINTAINERS_CANCEL, actor, target: "bob", outcome },
      { action: AUDIT_ACTIONS.MAINTAINERS_INVITE, actor, target: "cleo", outcome },
    ]);
    await seedScheduling(medplum.records.create);
    const log = await readActivity(admin, { filters: {}, cursor: null }, reader);
    assert.ok(log.ok, JSON.stringify(log));
    assert.equal(log.rows.length, 3);
    assert.deepEqual(await unconfirmed(), []);
  });

  void it("takes GitHub's list over a lost answer", async () => {
    github.answers = "done, unanswered";
    assert.deepEqual(await sendInvitation(admin, CLEO, reader), { ok: true });
    assert.equal((await outside()).at(0)?.outcome, "succeeded");
  });

  void it("leaves a change without an answer open, and sends nothing on top of it", async () => {
    github.answers = "lost";
    const open = { ok: false, code: "unconfirmed" } as const;
    assert.deepEqual(await revokeAccess(admin, ANN, reader), open);
    assert.deepEqual(await unconfirmed(), ["revoke ann"]);
    assert.equal((await outside()).at(0)?.outcome, "unconfirmed");
    const staff = await getMaintainerAccessModel({ role: "staff" }, reader);
    assert.deepEqual(staff.unconfirmed, []);

    // GitHub gets to it after all, and its list closes the change when somebody looks.
    github.maintainers.length = 0;
    assert.deepEqual(await checkChanges(admin, reader), { ok: true });
    assert.equal((await outside()).at(0)?.outcome, "succeeded");
    assert.deepEqual(await unconfirmed(), []);
    assert.equal(github.changes.length, 1);
  });

  void it("closes a change GitHub never carried out as failed, and lets it be asked again", async () => {
    github.answers = 502;
    assert.deepEqual(await sendInvitation(admin, CLEO, reader), { ok: false, code: "unconfirmed" });
    github.answers = "done";
    // The next change begins by reading GitHub's list, which settles the one before it.
    assert.deepEqual(await sendInvitation(admin, CLEO, reader), { ok: true });
    assert.deepEqual(
      (await outside()).map(({ outcome }) => outcome),
      ["succeeded", "failed"],
    );
  });

  void it("says what GitHub refused", async () => {
    for (const [status, code] of [
      [422, "limit"],
      [403, "forbidden"],
      [404, "not_found"],
      [409, "unavailable"],
    ] as const) {
      github.answers = status;
      assert.deepEqual(await sendInvitation(admin, CLEO, reader), { ok: false, code });
    }
    const outcomes = (await outside()).map(({ outcome }) => outcome);
    assert.deepEqual(outcomes, ["failed", "failed", "failed", "failed"]);
  });

  void it("asks for nothing it could not write down first", async () => {
    medplum.interfere(async (sent, forward) =>
      isCommit(sent) ? Response.json({}, { status: 403 }) : forward(),
    );
    assert.deepEqual(await revokeAccess(admin, ANN, reader), { ok: false, code: "unavailable" });
    assert.deepEqual(github.changes, []);
  });

  void it("does not call a change done whose outcome it could not record", async () => {
    let commits = 0;
    medplum.interfere(async (sent, forward) => {
      if (isCommit(sent)) commits += 1;
      return commits > 1 ? Response.json({}, { status: 403 }) : forward();
    });
    assert.deepEqual(await sendInvitation(admin, CLEO, reader), { ok: false, code: "unconfirmed" });
    medplum.interfere(null);
    // For as long as somebody may still be waiting for it, it is in progress and nothing more.
    assert.deepEqual(await unconfirmed(), []);
    assert.deepEqual(await cancelInvitation(admin, { invitationId: 90 }, reader), {
      ok: false,
      code: "unconfirmed",
    });
    minutesLater();
    assert.deepEqual(await unconfirmed(), ["invite cleo"]);
    assert.deepEqual(await checkChanges(admin, reader), { ok: true });
    assert.equal((await outside()).at(0)?.outcome, "succeeded");
    assert.deepEqual(github.changes, ["PUT /collaborators/cleo"]);
  });

  void it("is only for administrators, as the server sees them now", async () => {
    const staff: Actor = await medplum.staff("staff", "Sam Staff");
    await assert.rejects(sendInvitation(staff, CLEO, reader));
    await assert.rejects(checkChanges(staff, reader));
    // Somebody whose page still thinks they are one.
    const former: Actor = { ...staff, role: "admin" };
    const refusal = { ok: false, code: "unavailable" } as const;
    assert.deepEqual(await sendInvitation(former, CLEO, reader), refusal);
    assert.deepEqual(github.changes, []);
    assert.deepEqual(await outside(), []);
  });

  void it("never touches the owner, and refuses what is no longer so", async () => {
    const owner = { username: "FDHS-Westchase-Gastroenterology" };
    assert.deepEqual(await sendInvitation(admin, owner, reader), { ok: false, code: "conflict" });
    assert.deepEqual(await revokeAccess(admin, { userId: 305283597 }, reader), {
      ok: false,
      code: "invalid",
    });
    assert.deepEqual(await sendInvitation(admin, { username: "bob" }, reader), {
      ok: false,
      code: "conflict",
    });
    assert.deepEqual(await sendInvitation(admin, { username: "nobody" }, reader), {
      ok: false,
      code: "not_found",
    });
    const gone = { ok: false, code: "not_found" } as const;
    assert.deepEqual(await revokeAccess(admin, { userId: 9 }, reader), gone);
    assert.deepEqual(await cancelInvitation(admin, { invitationId: 81 }, reader), gone);
    assert.deepEqual(github.changes, []);
  });

  void it("shows no list while GitHub cannot be reached", async () => {
    github.isUp = false;
    const model = await getMaintainerAccessModel(admin, reader);
    assert.deepEqual(model, { state: "unavailable", unconfirmed: [] });
    assert.deepEqual(await checkChanges(admin, reader), { ok: false, code: "unavailable" });
    github.isUp = true;
    github.replies.set(PATHS.invitations, {});
    assert.equal((await getMaintainerAccessModel(admin, reader)).state, "unavailable");
  });
});
