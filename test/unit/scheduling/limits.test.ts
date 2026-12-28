import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { MAX_UPDATES } from "@/platform/medplum/transaction";

import { workweek } from "../../../medplum/seeds/practice";
import { addProvider, addType, startPractice } from "../../support/practice";
import type { TestPractice } from "../../support/practice";

/* One save changes at most fifty stored records, and one setting can reach every provider and
   every type. A practice several times this one's size still fits; past that a change is refused
   whole and nothing of it is kept. */

const PROVIDERS = 12;
const TYPES = 12;

void describe("a practice of twelve providers and twelve visit types", () => {
  let practice: TestPractice;
  /** How many stored records each save so far changed. */
  let saves: number[];
  before(async () => {
    practice = await startPractice();
    saves = [];
    for (let index = 1; index <= PROVIDERS; index += 1) {
      // Settings are changed one after another, as an administrator would.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await addProvider(practice, index % 2 === 0 ? practice.tampaId : practice.lutzId, {
        name: `Provider ${index}`,
      });
    }
    const { providers } = await practice.read();
    for (const { id, hoursVersion } of providers) {
      // The same: each save starts from the one before it.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await practice.change({
        kind: "set_provider_weekly_hours",
        id,
        expectedVersion: String(hoursVersion),
        startsOn: "2027-06-01",
        hours: workweek(480, 1020).map((day) => ({
          ...day,
          locationId: practice.tampaId,
          followsOffice: true,
        })),
        keepBooked: false,
        dryRun: false,
      });
    }
    practice.medplum.interfere(async (request, forward) => {
      if (request.url.endsWith("/fhir/R4")) {
        const body = await request.clone().text();
        saves.push(body.match(/"method":"PUT"/gu)?.length ?? 0);
      }
      return forward();
    });
    const providerIds = providers.map(({ id }) => id);
    for (let index = 1; index <= TYPES; index += 1) {
      // The same: each type joins the list after the one before it.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await addType(practice, { name: `Type ${index}`, providerIds });
    }
  });

  const fits = async (change: () => Promise<unknown>) => {
    saves = [];
    await change();
    const largest = Math.max(...saves);
    assert.ok(largest > 0 && largest <= MAX_UPDATES, `${largest} records changed`);
  };

  void it("adds a type every provider offers", async () => {
    const { providers } = await practice.read();
    await fits(async () =>
      addType(practice, { name: "One more", providerIds: providers.map(({ id }) => id) }),
    );
  });

  void it("changes the booking interval", async () => {
    await fits(async () =>
      practice.change({
        kind: "set_booking_interval",
        id: practice.configurationId,
        expectedVersion: "1",
        minutes: 30,
      }),
    );
  });

  void it("moves everyone who follows an office's hours", async () => {
    const office = (await practice.read()).offices.find(({ id }) => id === practice.tampaId);
    await fits(async () =>
      practice.change({
        kind: "save_location_details",
        id: practice.tampaId,
        expectedVersion: String(office?.detailsVersion),
        name: "Tampa",
        street: "1 Example Way",
        city: "Tampa",
        region: "FL",
        postal: "33600",
        mapsQuery: "1 Example Way, Tampa, FL",
        hours: workweek(540, 960),
        keepBooked: true,
        dryRun: false,
      }),
    );
  });

  void it("retires an office", async () => {
    const office = (await practice.read()).offices.find(({ id }) => id === practice.lutzId);
    await fits(async () =>
      practice.change({
        kind: "retire_location",
        id: practice.lutzId,
        expectedVersion: String(office?.detailsVersion),
      }),
    );
  });
});
