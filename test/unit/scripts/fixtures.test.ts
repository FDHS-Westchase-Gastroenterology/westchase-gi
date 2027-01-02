import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { readExport, sourceFrom } from "../../../medplum/importer/source";
import { checkDemoData } from "../../../scripts/demo-data/checks.mjs";
import { exportPractice, generatePractice } from "../../../scripts/demo-data/practice.mjs";
import {
  fictionalPhone,
  isFictionalPhone,
  isMockEmail,
} from "../../../scripts/fixtures/fictional.mjs";
import { tempDir } from "../../support/process";

const NOW = Date.parse("2026-06-10T15:00:00Z");
const folder = tempDir("demo-data-");

const demoData = (...args: readonly string[]) =>
  spawnSync(
    process.execPath,
    ["--import", "./test/register.mjs", "scripts/demo-data-cli.mjs", ...args],
    { encoding: "utf8" },
  );

void describe("fictional data", () => {
  void it("recognizes the reserved phone block and mock.com", () => {
    assert.equal(fictionalPhone("813", 7), "8135550107");
    assert.equal(isFictionalPhone("7275550199"), true);
    assert.equal(isFictionalPhone("8135550100", "813"), true);
    for (const phone of ["8135550200", "81355501000", "813-555-0100", "8135640315"])
      assert.equal(isFictionalPhone(phone), false);
    assert.equal(isFictionalPhone("7275550100", "813"), false);
    assert.deepEqual(
      ["a@mock.com", "a@notmock.com", "a@mock.com.test"].map((email) => isMockEmail(email)),
      [true, false, false],
    );
  });

  void it("demo-data still refuses a real-looking phone or email", () => {
    const data = generatePractice({ seed: "fixtures-test", now: NOW, profile: "full" });
    assert.deepEqual(checkDemoData(data), []);
    const [patient] = data.rows.patients;
    patient.phone = "8135640315";
    patient.email = "someone@gmail.com";
    const problems = checkDemoData(data).join("\n");
    assert.match(problems, /outside 555-0100/);
    assert.match(problems, /gmail|mock\.com/);
  });
});

void describe("demo-data export", () => {
  const options = ["--profile", "intake", "--now", "2026-06-10T15:00:00Z"];

  void it("writes what the importer reads, the same for the same seed and clock", () => {
    const out = join(folder, "practice");
    assert.equal(demoData("export", out, ...options).status, 0);
    const written = readExport(out);
    const data = generatePractice({ seed: "westchase-demo-v1", now: NOW, profile: "intake" });
    assert.equal(written.digest, sourceFrom(exportPractice(data, NOW)).digest);
    assert.ok(written.rows("requests").length > 0);
    assert.equal(written.rows("patients").length, 0);

    const fullOut = join(folder, "practice-full");
    assert.equal(
      demoData("export", fullOut, "--profile", "full", "--now", "2026-06-10T15:00:00Z").status,
      0,
    );
    const fullWritten = readExport(fullOut);
    const fullData = generatePractice({ seed: "westchase-demo-v1", now: NOW, profile: "full" });
    assert.equal(fullWritten.digest, sourceFrom(exportPractice(fullData, NOW)).digest);
    assert.ok(fullWritten.rows("patients").length > 0);
    assert.ok(fullWritten.rows("appointments").length > 0);
    assert.ok(fullWritten.rows("patient_clinical_records").length > 0);
    assert.ok(fullWritten.rows("patient_billing_entries").length > 0);
  });

  void it("does not write into a folder that holds something", () => {
    const kept = join(folder, "requests.ndjson");
    writeFileSync(kept, "kept");
    const { status, stderr } = demoData("export", folder, ...options);
    assert.equal(status, 1);
    assert.match(stderr, /is not empty/);
    assert.equal(readFileSync(kept, "utf8"), "kept");
  });
});
