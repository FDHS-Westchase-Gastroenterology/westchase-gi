import "server-only";

import { connectAs, SERVICE_IDENTITIES } from "@/platform/medplum/clients";
import { isDeployed, isHeld, readRevision } from "@/platform/medplum/revision";
import { FhirReader } from "@/platform/medplum/search";
import { medplumBaseUrl, requiredSetting, setting } from "@/platform/medplum/settings";
import { askTables } from "@/platform/store/stores";

/* Whether this process could do the portal's work. A deployment asks before it sends people here,
   and an alarm may ask later. The load balancer asks /api/health instead, so that an outage of
   something else never takes down the servers that would say so. */

/** Every setting without which something in the portal or on the public form does not work. */
const SETTINGS = [
  "APP_ENV",
  "INTAKE_SUBMISSION_KEY",
  "MEDPLUM_PORTAL_CLIENT_ID",
  "MEDPLUM_PROJECT_ID",
  "PORTAL_BASE_URL",
  "RATE_LIMIT_HMAC_KEY",
  "SES_FROM",
  "SESSION_ENCRYPTION_KEY",
  "SETUP_ENCRYPTION_KEY",
  "WORKFLOW_COMMAND_HMAC_KEY",
] as const;

export interface Readiness {
  /** Every check below holds. */
  readonly ready: boolean;
  /** Every setting is there. */
  readonly settings: boolean;
  /** Medplum lets in each of the identities this process works with. */
  readonly identities: boolean;
  /** They work in the project this environment was given, and in no other. */
  readonly project: boolean;
  /** The project has the policies and profiles this app was built with. */
  readonly definitions: boolean;
  /** Each table answers. */
  readonly tables: boolean;
  /** An operator holds writes back, as during a deployment. Pages work, and changes wait. */
  readonly held: boolean;
}

/** What an attempt came to, or null. Why it failed is for the log, which never gets a value. */
async function settled<Result>(
  what: string,
  attempt: () => Promise<Result> | Result,
): Promise<Result | null> {
  try {
    return await attempt();
  } catch (error) {
    console.error(`[ready] ${what}`, error instanceof Error ? error.message : "failed");
    return null;
  }
}

async function look(): Promise<Readiness> {
  const [settings, connections, revision, tables] = await Promise.all([
    settled("settings", () => {
      medplumBaseUrl();
      return SETTINGS.map((name) => requiredSetting(name));
    }),
    settled("identities", async () =>
      Promise.all(SERVICE_IDENTITIES.map(async (identity) => connectAs(identity))),
    ),
    settled("project", async () => readRevision(new FhirReader(await connectAs("requests")))),
    settled("tables", async () => {
      await askTables();
      return true;
    }),
  ]);
  const checks = {
    settings: settings !== null,
    identities: connections !== null,
    project: revision !== null && revision.meta.project === setting("MEDPLUM_PROJECT_ID"),
    definitions: revision !== null && isDeployed(revision),
    tables: tables !== null,
  };
  return {
    ready: Object.values(checks).every(Boolean),
    ...checks,
    held: revision !== null && isHeld(revision),
  };
}

/** Anybody can ask, so one answer serves everybody who asks within this time. */
const FRESH_MS = 5000;
let latest: { readonly at: number; readonly answer: Promise<Readiness> } | null = null;

export async function readiness(now: number = Date.now()): Promise<Readiness> {
  if (latest === null || now - latest.at >= FRESH_MS) latest = { at: now, answer: look() };
  return latest.answer;
}
