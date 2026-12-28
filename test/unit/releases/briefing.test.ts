import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { PORTAL_RELEASE_BRIEFING } from "@/domains/releases/contract";
import {
  getPortalReleaseState,
  recordPortalRelease,
} from "@/domains/releases/server/release-briefing";
import type { PortalReleaseStep } from "@/domains/releases/server/release-briefing";
import {
  getPortalReleaseEngagement,
  readEngagement,
  toEngagement,
} from "@/domains/releases/server/release-engagement";
import type { Engagement } from "@/domains/releases/server/release-engagement";
import { extInteger } from "@/platform/medplum/fhir";
import type { FhirReader } from "@/platform/medplum/search";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum, TestStaff } from "../../support/medplum";

const RELEASE = PORTAL_RELEASE_BRIEFING.id;
const OPENED = "2027-01-04T15:00:00.000Z";
const LATER = "2027-01-04T15:30:00.000Z";

void describe("a release briefing", () => {
  let medplum: TestMedplum;
  let robin: TestStaff;
  let reader: FhirReader;

  beforeEach(async () => {
    mock.timers.reset();
    medplum = await startMedplum();
    mock.timers.enable({ apis: ["Date"], now: Date.parse(OPENED) });
    robin = await medplum.staff("staff", "Robin Example");
    reader = await medplum.readerAs("portal-administrator");
  });
  afterEach(() => {
    mock.timers.reset();
  });

  const take = async (step: PortalReleaseStep, actor = robin) =>
    recordPortalRelease(actor, { step, releaseId: RELEASE });
  const state = async (actor = robin) => getPortalReleaseState(actor, RELEASE, reader);
  const actions = async () => {
    const events = await medplum.records.all("AuditEvent");
    return events.flatMap(({ type, subtype }) =>
      type.code === "business" ? [subtype?.at(0)?.code] : [],
    );
  };

  void it("counts what one person did with it, each step in its own way", async () => {
    assert.deepEqual(await state(), { status: "unseen" });
    // Nothing can be done with a briefing before it is opened.
    for (const step of ["guide", "dismiss", "acknowledge", "hide"] as const) {
      assert.equal(await take(step), false, step);
    }
    assert.equal(await take("open"), true);
    assert.deepEqual(await state(), {
      status: "available",
      firstOpenedAt: OPENED,
      acknowledgedAt: null,
    });

    mock.timers.setTime(Date.parse(LATER));
    for (const step of ["open", "guide", "guide", "dismiss", "acknowledge"] as const) {
      assert.equal(await take(step), true, step);
    }
    assert.deepEqual(await getPortalReleaseEngagement(RELEASE, reader), {
      status: "available",
      rows: [
        {
          releaseId: RELEASE,
          staffUserId: robin.id,
          displayName: "Robin Example",
          email: robin.email,
          active: true,
          firstOpenedAt: OPENED,
          lastViewedAt: LATER,
          viewCount: 2,
          acknowledgedAt: LATER,
          hiddenAt: null,
          guideOpenedAt: LATER,
          lastGuideOpenedAt: LATER,
          guideOpenCount: 2,
          lastDismissedAt: LATER,
          dismissCount: 1,
        },
      ],
    });
    // Agreeing twice is agreeing once.
    const before = await actions();
    assert.equal(await take("acknowledge"), true);
    assert.deepEqual(await actions(), before);
    assert.deepEqual(
      new Set(before),
      new Set([
        "staff.release_open",
        "staff.release_view",
        "staff.release_guide_open",
        "staff.release_dismiss",
        "staff.release_acknowledge",
      ]),
    );
  });

  void it("is gone once hidden, or two days after it was first opened", async () => {
    const alex = await medplum.staff("admin", "Alex Example");
    await take("open");
    await take("open", alex);
    await take("hide");
    assert.deepEqual(await state(), { status: "hidden" });
    mock.timers.setTime(Date.parse(OPENED) + 48 * 60 * 60 * 1000 - 1);
    reader = await medplum.readerAs("portal-administrator");
    assert.equal((await state(alex)).status, "available");
    mock.timers.setTime(Date.parse(OPENED) + 48 * 60 * 60 * 1000);
    assert.deepEqual(await state(alex), { status: "expired" });
    assert.deepEqual(await state(), { status: "hidden" });
  });

  void it("begins one record however often it is opened at once", async () => {
    assert.deepEqual(await Promise.all([take("open"), take("open"), take("open")]), [
      true,
      true,
      true,
    ]);
    const { matches } = await reader.all("Basic", {
      code: "https://westchasegi.com/fhir/record|release-engagement",
    });
    assert.equal(matches.length, 1);
    const read = await getPortalReleaseEngagement(RELEASE, reader);
    assert.equal(read.status === "available" && read.rows.at(0)?.viewCount, 3);
  });

  void it("answers unavailable for everyone when one record cannot be right", async () => {
    await take("open");
    const alex = await medplum.staff("admin", "Alex Example");
    const right: Engagement = {
      releaseId: RELEASE,
      staffUserId: alex.id,
      firstOpenedAt: OPENED,
      lastViewedAt: LATER,
      viewCount: 2,
      acknowledgedAt: null,
      hiddenAt: null,
      guideOpenedAt: OPENED,
      lastGuideOpenedAt: LATER,
      guideOpenCount: 1,
      lastDismissedAt: null,
      dismissCount: 0,
    };
    await medplum.records.create(toEngagement(right));
    const stored = await readEngagement(reader, alex.id, RELEASE);
    assert.ok(stored);
    assert.equal((await getPortalReleaseEngagement(RELEASE, reader)).status, "available");

    const wrong: readonly (readonly [string, Engagement])[] = [
      ["viewed before it was opened", { ...right, lastViewedAt: "2027-01-04T14:00:00.000Z" }],
      ["never viewed", { ...right, viewCount: 0 }],
      ["guide opened no times", { ...right, guideOpenCount: 0 }],
      ["no last time for the guide", { ...right, lastGuideOpenedAt: null }],
      ["dismissed at no time", { ...right, dismissCount: 1 }],
      ["nobody on the staff", { ...right, staffUserId: "11111111-1111-4111-8111-111111111111" }],
    ];
    for (const [name, engagement] of wrong) {
      await medplum.records.update({
        ...stored,
        ...toEngagement(engagement),
        meta: stored.meta,
        id: stored.id,
      });
      assert.deepEqual(
        await getPortalReleaseEngagement(RELEASE, reader),
        { status: "unavailable" },
        name,
      );
    }
    await medplum.records.update({ ...stored, extension: [...extInteger("view-count", 1)] });
    assert.deepEqual(await state(alex), { status: "unavailable" });
  });

  void it("records nothing for someone who is not on the staff, or while the store is down", async () => {
    const stranger = { ...robin, id: "11111111-1111-4111-8111-111111111111" };
    assert.equal(await take("open", stranger), false);
    medplum.interfere(async (sent, forward) =>
      sent.url.includes("/Basic")
        ? Response.json({ resourceType: "OperationOutcome" }, { status: 503 })
        : forward(),
    );
    assert.deepEqual(await state(), { status: "unavailable" });
    assert.deepEqual(await getPortalReleaseEngagement(RELEASE, reader), { status: "unavailable" });
  });
});
