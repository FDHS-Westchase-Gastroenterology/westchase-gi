import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { listen } from "../../medplum/local/listen";
import { LocalMedplum } from "../../medplum/local/server";
import { openGitHub } from "../../test/support/github";
import { openFunction } from "../../test/support/lambda";
import { openMailSink } from "../../test/support/mail-sink";
import { PROFILES } from "../demo-data/generate.mjs";
import { repoRoot } from "../port-holder.mjs";
import { openPractice } from "./practice";
import {
  assertDevelopment,
  BRIDGE,
  keepSettings,
  portalEnvironment,
  servicePorts,
  SIGN_IN,
  TABLES,
  takeLocalSettings,
} from "./settings";
import { answerTables } from "./tables";
import { startWorkers } from "./workers";

const HELP = `The site and the staff portal on this computer, with a fictional practice

npm run dev -- [options]

Options:
  -p, --port NUMBER   Where Next.js listens; default 3000. The services beside it use the ports
                      10000 above
  --profile NAME      full (default): a worked practice. intake: only new requests
  --seed TEXT         Repeatable content; default westchase-demo-v1

Medplum, DynamoDB, Amazon SES and the GitHub bridge are stand-ins in this process. They hold
fictional records in memory, send nothing, and forget everything when it ends. Email the portal
sends is printed here. It does not run with APP_ENV=staging or APP_ENV=production.
`;

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      port: { type: "string", short: "p", default: "3000" },
      profile: { type: "string", default: "full" },
      seed: { type: "string", default: "westchase-demo-v1" },
    },
  });
  if (values.help === true) {
    console.log(HELP);
    return;
  }
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 55_000) {
    throw new Error("--port must be from 1024 to 55000");
  }
  if (!PROFILES.includes(values.profile)) {
    throw new Error(`--profile must be ${PROFILES.join(" or ")}`);
  }
  assertDevelopment();
  takeLocalSettings(port);

  const ports = servicePorts(port);
  const server = new LocalMedplum();
  server.accounts.fixedCode = SIGN_IN.code;
  await listen(ports.medplum, async (request) => server.handle(request));
  await listen(ports.tables, answerTables(new Map(TABLES.map(({ name, key }) => [name, { key }]))));
  await openMailSink(({ to, subject, text }) => {
    console.log(`\n[email] to ${to}: ${subject}\n${text}\n`);
  });
  openGitHub();
  const bridge = await import("../../workers/github-bridge/handler");
  await openFunction(BRIDGE, async (event) => ({ ...(await bridge.handler(event)) }));

  console.log("Filling the fictional practice…");
  const filled = await openPractice(server, {
    profile: values.profile,
    seed: values.seed,
    now: new Date(),
  });
  mkdirSync(join(repoRoot, ".logs"), { recursive: true });
  keepSettings(port);
  const workers = startWorkers(server);
  console.log(
    `${filled.patients} patients, ${filled.requests} requests and ${filled.staff} staff, all fictional.
Sign in at http://localhost:${port}/admin as ${SIGN_IN.administrator} with the password
${SIGN_IN.password} and the code ${SIGN_IN.code}.`,
  );

  const next = join(repoRoot, "node_modules", ".bin", "next");
  const portal = spawn(next, ["dev", "-p", String(port)], {
    cwd: repoRoot,
    env: portalEnvironment(),
    stdio: "inherit",
  });
  for (const signal of SIGNALS) {
    process.on(signal, () => {
      portal.kill(signal);
    });
  }
  portal.on("error", (error) => {
    console.error(`Next.js did not start: ${error.message}`);
    process.exit(1);
  });
  portal.on("exit", (code) => {
    workers.stop();
    process.exit(code ?? 1);
  });
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
