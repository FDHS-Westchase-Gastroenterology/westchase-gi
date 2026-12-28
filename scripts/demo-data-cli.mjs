import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { TABLE_NAMES, TABLES } from "../medplum/importer/schema.ts";
import { checkDemoData } from "./demo-data/checks.mjs";
import { summarize } from "./demo-data/generate.mjs";
import { exportPractice, generatePractice } from "./demo-data/practice.mjs";

const HELP = `A fictional practice for the portal

npm run demo:data -- plan [options]        Default. Generate it, run the bar, print the summary
npm run demo:data -- check [options]       Same as plan, and fail on any problem (CI-safe)
npm run demo:data -- export DIR [options]  Write it to an empty folder as an export of the former
                                           portal, for "npm run medplum -- import DIR"

Options:
  --seed TEXT          Repeatable content; default westchase-demo-v1
  --profile NAME       full (default): a worked practice. intake: only new requests, no appointments
  --now ISO_TIMESTAMP  Reference clock; default the current time

It needs no network. "npm run dev" fills the local portal with the same practice.
`;

/** Writes the tables the way legacy/export.sql leaves them. */
function writeExport(folder, tables, now) {
  mkdirSync(folder, { recursive: true });
  if (readdirSync(folder).length > 0) throw new Error(`${folder} is not empty`);
  for (const name of TABLE_NAMES) {
    const lines = tables[name].map((row) => `${JSON.stringify(row)}\n`);
    writeFileSync(join(folder, `${name}.ndjson`), lines.join(""));
  }
  const inventory = {
    takenAt: new Date(now).toISOString(),
    frozen: true,
    tables: Object.fromEntries(
      TABLE_NAMES.map((name) => [
        name,
        { rows: tables[name].length, columns: Object.keys(TABLES[name].shape) },
      ]),
    ),
  };
  writeFileSync(join(folder, "inventory.json"), `${JSON.stringify(inventory, null, 2)}\n`);
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean" },
      seed: { type: "string", default: "westchase-demo-v1" },
      profile: { type: "string", default: "full" },
      now: { type: "string" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const [command = "plan", folder, ...rest] = positionals;
  const isExport = command === "export";
  if (!["plan", "check", "export"].includes(command) || rest.length > 0)
    throw new Error("Choose plan, check, or export; see --help");
  if (isExport !== (folder !== undefined))
    throw new Error("Export takes one folder, and nothing else does; see --help");
  const now = values.now ? Date.parse(values.now) : Date.now();
  if (Number.isNaN(now)) throw new Error("--now must be an ISO timestamp");

  const data = generatePractice({ seed: values.seed, now, profile: values.profile });
  const problems = checkDemoData(data);
  console.log(JSON.stringify(summarize(data), null, 2));
  const bar = problems.length ? problems.slice(0, 50) : "meets the bar";
  console.log(JSON.stringify({ bar, total: problems.length }, null, 2));
  if (problems.length) {
    process.exitCode = 1;
    return;
  }
  if (isExport) {
    writeExport(resolve(folder), exportPractice(data, now), now);
    console.log(`Written to ${resolve(folder)}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
