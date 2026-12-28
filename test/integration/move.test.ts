import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { readExport } from "../../medplum/importer/source";
import { runCommandLine } from "../../medplum/operator/commands";
import { startEmptyServer } from "../support/medplum";

/* The rehearsal of the move, on the pinned server and with the commands of its operator: a new
   project, the definitions, an export brought over twice and compared, and the portal opened. One
   export is a fictional practice of a real one's size. The other comes out of the former portal's
   own database, built once more from the commit that last had it. */

const { MEDPLUM_TEST_BASE_URL, WGI_FORMER_DATABASE_SERVER: databaseServer } = process.env;
if (MEDPLUM_TEST_BASE_URL === undefined) {
  throw new Error("MEDPLUM_TEST_BASE_URL must name the pinned Medplum server");
}
if (databaseServer === undefined) {
  throw new Error("WGI_FORMER_DATABASE_SERVER must name a disposable PostgreSQL on this machine");
}

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const program = (...args: readonly string[]) => {
  execFileSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./test/register.mjs", ...args],
    { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] },
  );
};

const EXPORTS = {
  "a practice of a real one's size": (folder: string) => {
    program("scripts/demo-data-cli.mjs", "export", folder);
  },
  "the former portal's own database": (folder: string) => {
    program("medplum/importer/legacy/former-portal.ts", databaseServer, folder);
  },
};

const made = new Set<string>();
const set = (name: string, value: string | undefined) => {
  process.env[name] = value;
  made.add(name);
};

async function run(...args: readonly string[]): Promise<string> {
  const lines: string[] = [];
  const isDone = await runCommandLine(args, (line) => {
    lines.push(line);
  });
  const text = lines.join("\n");
  assert.equal(isDone, true, `${args[0]}: ${text}`);
  return text;
}

/** Settings a command wrote to a file, taken over by this process. */
function adopt(file: string): void {
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const [name, value] = line.split("=");
    set(name, value);
  }
}

void describe("the move from the former portal, rehearsed", () => {
  let folder: string;

  before(() => {
    folder = mkdtempSync(join(tmpdir(), "wgi-move-"));
  });
  after(() => {
    rmSync(folder, { recursive: true });
    for (const name of made) Reflect.deleteProperty(process.env, name);
  });

  for (const [index, [name, write]] of Object.entries(EXPORTS).entries()) {
    void it(`brings over ${name}, and opens`, async () => {
      const own = join(folder, `export-${index}`);
      write(own);
      await startEmptyServer();
      set("APP_ENV", "development");
      set("MEDPLUM_OPERATOR_EMAIL", process.env.MEDPLUM_TEST_ADMIN_EMAIL);
      set("MEDPLUM_OPERATOR_PASSWORD", process.env.MEDPLUM_TEST_ADMIN_PASSWORD);
      set("MEDPLUM_PROJECT_ID", await run("new-project", "--name", `Fictional move ${index}`));
      const deployed = join(folder, `deployed-${index}`);
      await run("deploy", "--credentials", deployed);
      adopt(deployed);
      const granted = join(folder, `granted-${index}`);
      await run("grant", "importer", "--credentials", granted);
      adopt(granted);

      const said = [
        await run("inspect", own),
        await run("import", own),
        await run("import", own),
        await run("reconcile", own),
      ].join("\n");
      const source = readExport(own);
      const requests = source.rows("requests");
      assert.ok(requests.length > 0);
      assert.match(said, new RegExp(`^requests: ${requests.length} of ${requests.length}$`, "mu"));
      const people = [...requests, ...source.rows("patients")];
      for (const { name: person, phone } of people) {
        assert.ok(!said.includes(person), "a name in a report");
        assert.ok(phone === null || !said.includes(phone), "a number in a report");
      }

      await run("revoke", "importer");
      assert.equal(await run("open"), "as medplum/ says\nwrites are open");
    });
  }
});
