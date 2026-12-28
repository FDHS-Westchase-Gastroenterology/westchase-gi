import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { runCommandLine } from "../../medplum/operator/commands";
import { checkConfiguration, probeServer } from "../../medplum/operator/drift";
import { startEmptyServer } from "../support/medplum";

/* A whole life of a project through the command line an operator uses, and what only a running
   server can tell: its own settings, by the way it behaves. */

if (process.env.MEDPLUM_TEST_BASE_URL === undefined) {
  throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
}

const MADE = [
  "MEDPLUM_OPERATOR_EMAIL",
  "MEDPLUM_OPERATOR_PASSWORD",
  "MEDPLUM_PROJECT_ID",
  "MEDPLUM_DEFINITIONS_CHECK_CLIENT_ID",
  "MEDPLUM_DEFINITIONS_CHECK_CLIENT_SECRET",
] as const;

let folder: string;
let url: string;

async function run(...args: readonly string[]) {
  const lines: string[] = [];
  const isDone = await runCommandLine(args, (line) => {
    lines.push(line);
  });
  return { isDone, lines };
}

const asOperator = () => {
  process.env.MEDPLUM_OPERATOR_EMAIL = process.env.MEDPLUM_TEST_ADMIN_EMAIL;
  process.env.MEDPLUM_OPERATOR_PASSWORD = process.env.MEDPLUM_TEST_ADMIN_PASSWORD;
};

before(async () => {
  ({ url } = await startEmptyServer());
  folder = mkdtempSync(join(tmpdir(), "wgi-operator-"));
});

after(() => {
  rmSync(folder, { recursive: true });
  for (const name of MADE) Reflect.deleteProperty(process.env, name);
});

void describe("the pinned server", () => {
  void it("is the reviewed version, closed to strangers, and searches what the app relies on", async () => {
    assert.deepEqual(await probeServer(url), []);
  });

  void it("is started in CI with the settings medplum/ asks for", () => {
    const file = new URL("medplum.config.json", import.meta.url);
    assert.deepEqual(checkConfiguration(JSON.parse(readFileSync(file, "utf8"))), []);
  });

  void it("says so when a search would lack its index", async () => {
    const { operator } = await startEmptyServer();
    assert.equal(await operator.canSearch("Task", "focus"), true);
    assert.equal(await operator.canSearch("Task", "no-such-thing"), false);
  });
});

void describe("an operator's day", () => {
  void it("makes, checks, opens and closes a project", async () => {
    asOperator();
    const made = await run("new-project", "--name", "Fictional project");
    assert.equal(made.isDone, true, made.lines.join("\n"));
    process.env.MEDPLUM_PROJECT_ID = made.lines.at(0);

    const rehearsed = await run("deploy", "--dry-run");
    assert.ok(rehearsed.lines.includes("created practice revision"));
    const file = join(folder, "credentials");
    const deployed = await run("deploy", "--credentials", file);
    assert.deepEqual(deployed, rehearsed);
    const credentials = readFileSync(file, "utf8");
    assert.ok(credentials.includes("MEDPLUM_REQUESTS_CLIENT_SECRET="));
    for (const secret of credentials.matchAll(/SECRET=(.+)/gu)) {
      assert.ok(!deployed.lines.join("\n").includes(secret[1]), "a secret was printed");
    }

    assert.deepEqual(await run("open"), {
      isDone: true,
      lines: ["as medplum/ says", "writes are open"],
    });
    const held = await run("hold");
    assert.match(held.lines.join("\n"), /^writes are held since /u);
    assert.equal((await run("open")).isDone, true);
  });

  void it("holds writes when a check by the lesser identity finds a difference", async () => {
    const file = join(folder, "check");
    assert.equal((await run("grant", "definitions-check", "--credentials", file)).isDone, true);
    for (const line of readFileSync(file, "utf8").trim().split("\n")) {
      const [name, value] = line.split("=");
      process.env[name] = value;
    }
    Reflect.deleteProperty(process.env, "MEDPLUM_OPERATOR_EMAIL");
    assert.deepEqual(await run("check", "--hold"), { isDone: true, lines: ["as medplum/ says"] });

    const config = join(folder, "config.json");
    writeFileSync(config, JSON.stringify({ registerEnabled: true }));
    const differing = await run("check", "--hold", "--server-config", config);
    assert.equal(differing.isDone, false);
    assert.match(differing.lines.join("\n"), /registerEnabled[^]+writes are held since/u);

    asOperator();
    assert.deepEqual((await run("open")).lines.at(-1), "writes are open");
    assert.equal((await run("revoke", "definitions-check")).isDone, true);
  });

  void it("proves with the canary that failed commands leave nothing", async () => {
    assert.deepEqual(await run("canary"), {
      isDone: true,
      lines: ["every failed command left nothing behind"],
    });
  });
});
