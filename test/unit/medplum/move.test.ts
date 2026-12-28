import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isRecord, stringIn } from "@/platform/medplum/fhir";
import { RECORD } from "@/platform/medplum/names";

import { runCommandLine } from "../../../medplum/operator/commands";
import { readSettings } from "../../../medplum/operator/definitions";
import { deploy, findRevision, grant, openWrites, revoke } from "../../../medplum/operator/deploy";
import { findDrift } from "../../../medplum/operator/drift";
import { EXPORT_FOLDER, FORMER } from "../../support/former-practice";
import { startEmptyServer } from "../../support/medplum";

/* The whole cutover as an operator does it: an empty project, the definitions, the importer let in
   for one task, the export tried and moved, the importer sent away, and the portal opened. The
   same test runs on the pinned server. */

const run = async (...args: readonly string[]) => {
  const lines: string[] = [];
  const isDone = await runCommandLine(args, (line) => {
    lines.push(line);
  });
  return { isDone, text: lines.join("\n") };
};

const UNVERIFIED = "an import was begun and not yet found to agree with its export";

void describe("the move from the former portal", () => {
  void it("goes from an empty server to an open portal", async () => {
    const { operator } = await startEmptyServer();
    process.env.APP_ENV = "development";
    const { id: projectId } = await operator.create({
      resourceType: "Project",
      name: "Fictional project",
      ...readSettings().project,
    });
    const inside = operator.inProject(projectId);
    // Credentials go where the deployment keeps its settings, which here is this process.
    const keep = (name: string, value: string) => {
      process.env[name] = value;
    };
    const practiceName = "Fictional GI Practice";
    await deploy({ server: operator, projectId, practiceName, keep, now: new Date() });
    await grant({ server: operator, projectId, keep }, "importer");

    const tried = await run("inspect", EXPORT_FOLDER);
    assert.equal(tried.isDone, true, tried.text);
    assert.deepEqual(await inside.search("Task"), [], "a trial leaves nothing behind");
    const early = await run("reconcile", EXPORT_FOLDER);
    assert.equal(early.isDone, false);
    assert.match(early.text, /nothing to compare/u);

    const moved = await run("import", EXPORT_FOLDER);
    assert.equal(moved.isDone, true, moved.text);
    assert.match(moved.text, /^requests: 26 of 26$/mu);
    // What an operator sees, and may keep, says nothing about anybody.
    for (const { name, phone } of FORMER.rows("requests")) {
      assert.ok(!moved.text.includes(name), "a name in the report");
      assert.ok(!moved.text.includes(phone), "a number in the report");
    }

    // While somebody has changed a record since, the project does not open.
    const [charge] = await inside.search("ChargeItem");
    await inside.update(charge, { ...charge, code: { ...charge.code, text: "Another visit" } });
    assert.equal((await run("reconcile", EXPORT_FOLDER)).isDone, false);
    const doubtful = await findDrift(operator, projectId, new Date());
    assert.ok(doubtful.findings.includes(UNVERIFIED), doubtful.findings.join("\n"));
    const [changed] = await inside.search("ChargeItem", { _id: charge.id });
    await inside.update(changed, { ...charge });
    const settled = await run("reconcile", EXPORT_FOLDER);
    assert.equal(settled.isDone, true, settled.text);

    await revoke(inside, "importer");
    assert.deepEqual(await findDrift(operator, projectId, new Date()), {
      findings: [],
      isHeld: true,
    });
    await openWrites(inside);
    const revision = await findRevision(inside);
    assert.ok(revision !== null && isRecord(revision, RECORD.revision));
    assert.equal(stringIn(revision, "import-source"), null);
  });
});
