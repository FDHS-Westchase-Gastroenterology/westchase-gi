import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import {
  credentialNames,
  OPERATOR_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import { isDevelopment } from "@/platform/medplum/settings";

import { onlyFictionalAws } from "../../test/support/aws";
import { FRONT_DESK } from "../demo-data/practice.mjs";
import { repoRoot } from "../port-holder.mjs";

/* The settings of a portal that `npm run dev` starts. Every one is made up here and works nowhere
   else: the services they lead to run on this computer, hold fictional records and end with it. */

/** Signs in anybody who works at the fictional practice. */
export const SIGN_IN = {
  administrator: FRONT_DESK,
  password: "fictional-portal-password",
  /** What every authenticator shows. */
  code: "123456",
} as const;

export const BRIDGE = "wgi-local-github-bridge";

/** The four tables, by their settings, and the parts of their keys (AWS.md, Step 4.3). */
export const TABLES = [
  { setting: "WGI_SESSIONS_TABLE", name: "wgi-local-sessions", key: ["sessionId"] },
  { setting: "WGI_RATE_LIMITS_TABLE", name: "wgi-local-rate-limits", key: ["bucketKey"] },
  { setting: "WGI_CONFIRMATIONS_TABLE", name: "wgi-local-confirmations", key: ["tokenHash"] },
  { setting: "WGI_TELEMETRY_TABLE", name: "wgi-local-telemetry", key: ["dayBucket", "metricKey"] },
] as const;

/** Where the stand-ins of a portal listen, which leaves room for more than one portal. */
export const servicePorts = (port: number) => ({ medplum: port + 10_000, tables: port + 10_001 });

const newKey = () => randomBytes(32).toString("base64");

const settingsFor = (port: number): Readonly<Record<string, string>> => {
  const ports = servicePorts(port);
  return {
    APP_ENV: "development",
    PORTAL_BASE_URL: `http://localhost:${port}`,
    MEDPLUM_BASE_URL: `http://127.0.0.1:${ports.medplum}/`,
    WGI_DYNAMODB_ENDPOINT: `http://127.0.0.1:${ports.tables}/`,
    WGI_GITHUB_BRIDGE_FUNCTION: BRIDGE,
    WORKFLOW_COMMAND_HMAC_KEY: newKey(),
    INTAKE_SUBMISSION_KEY: newKey(),
    RATE_LIMIT_HMAC_KEY: newKey(),
    SESSION_ENCRYPTION_KEY: newKey(),
    SETUP_ENCRYPTION_KEY: newKey(),
    ...Object.fromEntries(TABLES.map(({ setting, name }) => [setting, name])),
  };
};

/** Only a developer's computer runs a portal like this. It says so before anything is started. */
export function assertDevelopment(): void {
  if (!isDevelopment()) {
    throw new Error(`The fictional practice does not run with APP_ENV=${process.env.APP_ENV}`);
  }
}

/** Gives this process the settings of a local portal, in place of any that lead somewhere real. */
export function takeLocalSettings(port: number): void {
  assertDevelopment();
  for (const name of Object.keys(process.env)) {
    if (/^(?:MEDPLUM|WGI|SES|PORTAL)_/u.test(name)) Reflect.deleteProperty(process.env, name);
  }
  onlyFictionalAws();
  Object.assign(process.env, settingsFor(port));
}

/** The portal's own share of the settings: never what only a worker or an operator holds. */
export function portalEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const identity of [...WORKER_IDENTITIES, ...OPERATOR_IDENTITIES]) {
    const { clientId, clientSecret } = credentialNames(identity);
    // Set to nothing rather than left out, because Next.js fills gaps from .env files.
    env[clientId] = "";
    env[clientSecret] = "";
  }
  return env;
}

const fileFor = (port: number) => join(repoRoot, ".logs", `portal-${port}.json`);
const environmentSchema = z.record(z.string(), z.string());

/** Leaves the settings for a script that needs the running portal's services. */
export function keepSettings(port: number): void {
  const names = /^(?:APP_ENV|AWS_|MEDPLUM_|PORTAL_BASE_URL|SESSION_|WGI_)/u;
  const kept = Object.entries(portalEnvironment()).filter(([name]) => names.test(name));
  writeFileSync(fileFor(port), JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
}

/** Takes over the settings of the portal that runs on a port. */
export function joinPortal(port: number): void {
  assertDevelopment();
  onlyFictionalAws();
  Object.assign(
    process.env,
    environmentSchema.parse(JSON.parse(readFileSync(fileFor(port), "utf8"))),
  );
}
