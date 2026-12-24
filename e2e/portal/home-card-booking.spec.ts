import { randomUUID } from "node:crypto";

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { runId, serviceDb } from "../harness/env";
import { savePatient } from "../harness/patients";
import { createSchedulingFixture, disposeSchedulingFixturesAfterEach } from "../harness/scheduling";
import { signIn } from "../harness/session";

disposeSchedulingFixturesAfterEach();

/* Issue #344: a start somebody else books between the month read and Book
   stays on the card. The day's popover comes back with the start struck
   and the nearest open one offered, and that one books. */

const PRACTICE_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const LONG_DAY = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

/* The popover can open on either side of the calendar. Pick a Wednesday
   with open neighbors on both sides, even across a month or DST change. */
function crossingDay(today: string): string {
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 2);
  date.setUTCDate(date.getUTCDate() + ((3 - date.getUTCDay() + 7) % 7));
  const tomorrow = new Date(date);
  tomorrow.setUTCDate(date.getUTCDate() + 1);
  if (date.getUTCDate() === 1 || tomorrow.getUTCDate() === 1) {
    date.setUTCDate(date.getUTCDate() + 7);
  }
  return date.toISOString().slice(0, 10);
}

/* Cross the row into the popup before heading to the first time. A direct
   diagonal to a time near the top can miss the other days entirely. */
async function crossToPopover(page: Page, dayButton: Locator, popover: Locator) {
  const from = await dayButton.boundingBox();
  const to = await popover.boundingBox();
  if (from === null || to === null) throw new Error("The day or its popover has no box");
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  /* Count real pointer entries on other open days, independent of generated IDs. */
  const crossing = await dayButton.evaluateHandle((origin) => {
    const root = origin.closest(".wgi-record-card");
    if (root === null) throw new Error("Missing booking card");
    const buttons = root.querySelectorAll("button[data-open-times]");
    const crossed = new Set<Element>();
    const controller = new AbortController();
    for (const button of buttons) {
      if (button !== origin) {
        button.addEventListener(
          "pointerenter",
          () => {
            crossed.add(button);
          },
          {
            signal: controller.signal,
          },
        );
      }
    }
    return { crossed, controller };
  });
  const edge = to.x > x ? to.x + 12 : to.x + to.width - 12;
  await page.mouse.move(edge, Math.max(to.y + 12, Math.min(y, to.y + to.height - 12)), {
    steps: 20,
  });
  const count = await crossing.evaluate(({ crossed, controller }) => {
    controller.abort();
    return crossed.size;
  });
  await crossing.dispose();
  expect(count, "The pointer must cross another open day on its way to the popup").toBeGreaterThan(
    0,
  );
  await expect(popover).toBeVisible();
}

function clockTime(label: string): string {
  const match = /^(\d+):(\d+)\s*(AM|PM)$/u.exec(label.trim());
  if (match === null) throw new Error(`Unexpected start label ${label}`);
  const hour = (Number(match[1]) % 12) + (match[3] === "PM" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

type BookingFixture = Readonly<{
  staff: Readonly<Awaited<ReturnType<typeof createSchedulingFixture>>["staff"]>;
  dispose: () => Promise<void>;
  patientIds: readonly string[];
  typeId: string;
}>;

async function cleanUpBooking(
  db: ReturnType<typeof serviceDb>,
  fixture: BookingFixture,
  requestId: string,
) {
  expect(
    (await db.from("appointments").delete().eq("created_by", fixture.staff.userId)).error,
  ).toBeNull();
  expect((await db.from("requests").delete().eq("id", requestId)).error).toBeNull();
  await fixture.dispose();
}

async function openBookingDay(page: Page, fixture: BookingFixture, name: string) {
  await signIn(page, fixture.staff);
  await page.goto("/admin?status=any");
  await page.getByRole("button", { name: `Open request for ${name}`, exact: true }).click();
  const card = page.locator(".wgi-record-card");
  await card.getByRole("radio", { name: "Appointment scheduled" }).click();
  await expect(card.getByLabel("Visit type")).toBeVisible();
  await card.getByLabel("Visit type").selectOption(fixture.typeId);

  const today = PRACTICE_DAY.format(new Date());
  const day = crossingDay(today);
  if (day.slice(0, 7) !== today.slice(0, 7))
    await card.getByRole("button", { name: /next month/iu }).click();
  /* The day's name carries its open count once the month has been read. */
  const dayButton = card.getByRole("button", {
    name: new RegExp(`^${LONG_DAY.format(new Date(`${day}T12:00:00Z`))}, \\d+ open times?$`, "u"),
  });
  await expect(dayButton).toBeVisible();
  return { card, day, dayButton };
}

test("an unlinked Home request shows live openings and books its chosen time", async ({ page }) => {
  test.setTimeout(120_000);
  const db = serviceDb();
  const prefix = `card-unlinked-${runId}`;
  const fixture = await createSchedulingFixture(db, prefix);
  const requestId = randomUUID();
  const name = `TEST Unlinked booking ${runId}`;
  try {
    expect(
      (
        await db
          .from("scheduling_locations")
          .update({ request_location: "tampa" })
          .eq("id", fixture.locationIds[0])
      ).error,
    ).toBeNull();
    expect(
      (
        await db.from("requests").insert({
          id: requestId,
          name,
          phone: "8135550196",
          email: `${prefix}@example.test`,
          location: "tampa",
          preferred_time: "morning",
          locale: "en",
          source_path: `/e2e/card-booking/${runId}`,
        })
      ).error,
    ).toBeNull();

    const { card, dayButton } = await openBookingDay(page, fixture, name);
    // Availability is visible as a disc and also included in the day's accessible name.
    await expect(dayButton).toHaveCSS("font-weight", "700");
    await dayButton.focus();
    await dayButton.press("Enter");
    const starts = page.locator(".wgi-day-popover").getByRole("group", {
      name: `TEST ${prefix} First, TEST ${prefix} First`,
    });
    await starts.getByRole("button").first().click();
    await card.getByRole("button", { name: "Book", exact: true }).click();
    await expect(card).toHaveCount(0);
    const visits = await db
      .from("appointments")
      .select("source_request_id,location_id")
      .eq("source_request_id", requestId);
    expect(visits.error).toBeNull();
    expect(visits.data).toEqual([
      { source_request_id: requestId, location_id: fixture.locationIds[0] },
    ]);
    const request = await db.from("requests").select("status").eq("id", requestId).single();
    expect(request.data).toEqual({ status: "booked" });
  } finally {
    const links = await db
      .from("patient_request_links")
      .select("patient_id")
      .eq("request_id", requestId);
    expect(links.error).toBeNull();
    fixture.patientIds.push(
      ...z
        .array(z.object({ patient_id: z.uuid() }))
        .parse(links.data)
        .map((link) => link.patient_id),
    );
    await cleanUpBooking(db, fixture, requestId);
  }
});

async function openLinkedBooking(
  page: Page,
  db: ReturnType<typeof serviceDb>,
  fixture: BookingFixture,
  requestId: string,
  name: string,
  prefix: string,
) {
  const patient = await db
    .from("patients")
    .select("version")
    .eq("id", fixture.patientIds[0])
    .single();
  expect(patient.error).toBeNull();
  expect(
    await savePatient(db, fixture.staff.userId, {
      kind: "link_request",
      patientId: fixture.patientIds[0],
      expectedVersion: z.object({ version: z.number() }).parse(patient.data).version,
      requestId,
    }),
  ).toMatchObject({ ok: true });

  const { card, day, dayButton } = await openBookingDay(page, fixture, name);
  const popover = page.locator(".wgi-day-popover");
  /* A pointer resting on a day opens it; the card may still be settling
     under the pointer, so rest on it again until the popover is up. */
  await expect(async () => {
    await page.mouse.move(0, 0);
    await dayButton.hover();
    await expect(popover).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const starts = popover.getByRole("group", {
    name: `TEST ${prefix} First, TEST ${prefix} First`,
  });
  return { card, day, dayButton, popover, starts };
}

test("Home Book recovers a start taken before it lands and books the nearest one", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const db = serviceDb();
  const prefix = `card-book-${runId}`;
  const fixture = await createSchedulingFixture(db, prefix);
  const requestId = randomUUID();
  const name = `TEST Card booking ${runId}`;
  try {
    const office = await db
      .from("scheduling_locations")
      .update({ request_location: "tampa" })
      .eq("id", fixture.locationIds[0]);
    expect(office.error).toBeNull();
    const staged = await db.from("requests").insert({
      id: requestId,
      name,
      phone: "8135550198",
      /* The global sweep removes a request a cancelled run leaves behind. */
      email: `card-book-${runId}@example.test`,
      location: "tampa",
      preferred_time: "morning",
      locale: "en",
      source_path: `/e2e/card-booking/${runId}`,
    });
    expect(staged.error).toBeNull();
    const { card, day, dayButton, popover, starts } = await openLinkedBooking(
      page,
      db,
      fixture,
      requestId,
      name,
      prefix,
    );
    const tile = starts.getByRole("button").first();
    await expect(tile).toBeVisible();
    const title = popover.getByRole("heading", {
      name: LONG_DAY.format(new Date(`${day}T12:00:00Z`)),
    });
    await expect(title).toBeVisible();

    /* A pointer resting on another open day moves the popover there, and
       resting on the first day again brings it back (issue #360). */
    const openDays = card.getByRole("button", { name: /, \d+ open times?$/u });
    const otherName = await openDays.evaluateAll(
      (buttons, first) =>
        buttons
          .map((button) => button.getAttribute("aria-label") ?? "")
          .find((name) => !name.startsWith(first)),
      LONG_DAY.format(new Date(`${day}T12:00:00Z`)),
    );
    if (otherName === undefined) throw new Error("The month offers only one open day");
    const otherTitle = popover.getByRole("heading", {
      name: otherName.replace(/, \d+ open times?$/u, ""),
    });
    await card.getByRole("button", { name: otherName, exact: true }).hover();
    await expect(otherTitle).toBeVisible();
    await expect(title).toHaveCount(0);
    await dayButton.hover();
    await expect(title).toBeVisible();

    /* The way from the day to its popover crosses other days; they do not
       take the popover on the way, as a menu aims at its submenu. */
    await crossToPopover(page, dayButton, popover);
    await expect(title).toBeVisible();
    await tile.hover();
    await expect(title).toBeVisible();
    const label = (await tile.textContent()) ?? "";
    await tile.click();

    /* Somebody else takes that start with the same provider and office. */
    const taken = await fixture.save({
      action: "command",
      idempotencyKey: randomUUID(),
      command: {
        kind: "book",
        patientId: fixture.patientIds[1],
        providerId: fixture.providerIds[0],
        locationId: fixture.locationIds[0],
        appointmentTypeId: fixture.typeId,
        expectedTypeVersion: 1,
        start: { date: day, time: clockTime(label) },
      },
    });
    expect(taken.ok).toBe(true);

    await card.getByRole("button", { name: "Book", exact: true }).click();
    await expect(popover.getByText("Booked a moment ago.")).toBeVisible();
    await expect(
      starts.getByRole("button", { name: `${label.trim()}, booked a moment ago` }),
    ).toBeDisabled();
    await expect(page.getByText("This view could not load")).toHaveCount(0);

    await popover.getByRole("button", { name: /^Use / }).click();
    await card.getByRole("button", { name: "Book", exact: true }).click();
    await expect(page.getByTestId("home-book-toast")).toContainText(`${name} is Scheduled.`);
    const booked = await db
      .from("appointments")
      .select("provider_id,status")
      .eq("patient_id", fixture.patientIds[0]);
    expect(booked.error).toBeNull();
    expect(booked.data).toEqual([{ provider_id: fixture.providerIds[0], status: "scheduled" }]);
  } finally {
    await cleanUpBooking(db, fixture, requestId);
  }
});

/* A Book the server refuses for good says why on the strip and offers
   Reload, not a Try again that would be refused the same way. */
test("Home Book explains a request booked elsewhere and reloads instead of retrying", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const db = serviceDb();
  const prefix = `card-refuse-${runId}`;
  const fixture = await createSchedulingFixture(db, prefix);
  const requestId = randomUUID();
  const name = `TEST Card refusal ${runId}`;
  try {
    const office = await db
      .from("scheduling_locations")
      .update({ request_location: "tampa" })
      .eq("id", fixture.locationIds[0]);
    expect(office.error).toBeNull();
    const staged = await db.from("requests").insert({
      id: requestId,
      name,
      phone: "8135550197",
      /* The global sweep removes a request a cancelled run leaves behind. */
      email: `card-refuse-${runId}@example.test`,
      location: "tampa",
      preferred_time: "morning",
      locale: "en",
      source_path: `/e2e/card-booking/${runId}`,
    });
    expect(staged.error).toBeNull();
    const { card, day, starts } = await openLinkedBooking(
      page,
      db,
      fixture,
      requestId,
      name,
      prefix,
    );
    await expect(starts.getByRole("button").nth(1)).toBeVisible();
    const elsewhere = (await starts.getByRole("button").nth(1).textContent()) ?? "";
    await starts.getByRole("button").first().click();

    /* Somebody else books the same request at another start. */
    const request = await db.from("requests").select("version").eq("id", requestId).single();
    expect(request.error).toBeNull();
    const other = await fixture.save({
      action: "command",
      idempotencyKey: randomUUID(),
      command: {
        kind: "book",
        patientId: fixture.patientIds[0],
        providerId: fixture.providerIds[0],
        locationId: fixture.locationIds[0],
        appointmentTypeId: fixture.typeId,
        expectedTypeVersion: 1,
        start: { date: day, time: clockTime(elsewhere) },
        sourceRequestId: requestId,
        requestVersion: z.object({ version: z.number() }).parse(request.data).version,
      },
    });
    expect(other.ok).toBe(true);

    await card.getByRole("button", { name: "Book", exact: true }).click();
    const strip = card.locator(".wgi-record-strip");
    await expect(strip.locator(".wgi-record-readout-value[data-failed]")).toHaveText(
      "Already booked",
    );
    await expect(strip).toContainText("Someone else just booked this request.");
    await expect(strip.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await strip.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(strip.locator(".wgi-record-readout-value[data-failed]")).toHaveCount(0);
    const appointments = await db
      .from("appointments")
      .select("status")
      .eq("patient_id", fixture.patientIds[0]);
    expect(appointments.error).toBeNull();
    expect(appointments.data).toEqual([{ status: "scheduled" }]);
  } finally {
    await cleanUpBooking(db, fixture, requestId);
  }
});
