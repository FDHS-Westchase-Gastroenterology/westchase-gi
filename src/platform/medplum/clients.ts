import "server-only";

import { z } from "zod";

import { boundedFetch, PAGE_READ_DEADLINE_MS } from "@/platform/http/bounded-reads";
import { isVercelPreview } from "@/platform/preview/environment";

import { MedplumConnection } from "./connection";
import { MedplumFailure, readFailure } from "./failure";
import { FhirReader } from "./search";
import { medplumBaseUrl, requiredSetting } from "./settings";

/* The app's own identities. Each has one job, its own credentials and its own access policy in
   medplum/policies, so a mistake in one domain cannot write another's records. None of them can
   manage accounts, policies or projects: that identity exists only in the account worker. */

export const SERVICE_IDENTITIES = [
  /** Request transitions, notes, staff intake and the print packet. */
  "requests",
  /** Visits, their reservations and the request each one is coordinated with. */
  "scheduling",
  /** Registration, demographics and request links. */
  "patients",
  /** Providers, offices, visit types, hours, recipients and the practice configuration. */
  "settings",
  "clinical",
  "billing",
  /** Tours, release engagement, preferences, onboarding and staff change intents. */
  "members",
  /** Creates the public intake graph and can read none of it back. */
  "intake-writer",
  /** Reads the revision, one submission's receipt and where notifications go. */
  "intake-resolver",
  /** Appends read, search and print evidence, and nothing else. */
  "access-audit",
  /** Sends the messages that were written down, right after an intake. The routine worker has it
   * too, for whatever is still waiting. */
  "delivery-job",
] as const;
/** Identities of the jobs that only run outside the web process. */
export const WORKER_IDENTITIES = ["reconciliation-job", "account-worker"] as const;
/** Identities only an operator's tool ever has, for the time of one task. */
export const OPERATOR_IDENTITIES = [
  /** Legal holds and early disposal. */
  "records-custodian",
  /** Compares the project with medplum/ and holds writes when the two differ. */
  "definitions-check",
  /** Fills an empty project from the former portal's records, while writes are held. */
  "importer",
] as const;

type ServiceIdentity = (typeof SERVICE_IDENTITIES)[number];
type WorkerIdentity = (typeof WORKER_IDENTITIES)[number];
type OperatorIdentity = (typeof OPERATOR_IDENTITIES)[number];
export type Identity = OperatorIdentity | ServiceIdentity | WorkerIdentity;

/** The identities whose membership administers the project, because Medplum shows nobody else its
    accounts. Neither ever runs in the web process. */
export const ADMINISTRATORS: ReadonlySet<Identity> = new Set([
  "account-worker",
  "definitions-check",
]);

const prefixOf = (identity: Identity) =>
  `MEDPLUM_${identity.replaceAll("-", "_").toUpperCase()}` as const;

/** The two settings that hold an identity's credentials. */
export const credentialNames = (identity: Identity) => ({
  clientId: `${prefixOf(identity)}_CLIENT_ID`,
  clientSecret: `${prefixOf(identity)}_CLIENT_SECRET`,
});

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

interface AccessToken {
  readonly value: string;
  readonly staleAt: number;
}

/** One sign-in per identity and process, shared by the requests that wait for it. */
const tokens = new Map<Identity, Promise<AccessToken>>();
const EXPIRY_MARGIN_MS = 60_000;
const TOKEN_DEADLINE_MS = 4000;

async function signIn(identity: Identity): Promise<AccessToken> {
  const names = credentialNames(identity);
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: requiredSetting(names.clientId),
    client_secret: requiredSetting(names.clientSecret),
  });
  const send = boundedFetch(TOKEN_DEADLINE_MS, { writeDeadlineMs: TOKEN_DEADLINE_MS });
  const response = await send(new URL("oauth2/token", medplumBaseUrl()), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new MedplumFailure(response.status < 500 ? "refused" : "unavailable", response.status);
  }
  const token = tokenSchema.parse(await response.json());
  return {
    value: token.access_token,
    staleAt: Date.now() + Math.max(0, token.expires_in * 1000 - EXPIRY_MARGIN_MS),
  };
}

/** An identity's access token, for the account worker's requests outside the FHIR API. */
export async function tokenFor(identity: Identity): Promise<string> {
  const known = await tokens.get(identity);
  if (known !== undefined && known.staleAt > Date.now()) return known.value;
  const fresh = signIn(identity);
  tokens.set(identity, fresh);
  try {
    return (await fresh).value;
  } catch (error) {
    // The next caller signs in again and does not inherit this failure.
    tokens.delete(identity);
    throw readFailure(error);
  }
}

export type Connect = (identity: Identity) => Promise<MedplumConnection>;

/** Connects as one of the app's own identities. */
export const connectAs: Connect = async (identity) =>
  new MedplumConnection({
    baseUrl: medplumBaseUrl(),
    accessToken: isVercelPreview() ? identity : await tokenFor(identity),
  });

/** Reads as the signed-in staff member, whose own access policy decides what comes back. */
export const readerFor = (accessToken: string, readDeadlineMs = PAGE_READ_DEADLINE_MS) =>
  new FhirReader(new MedplumConnection({ baseUrl: medplumBaseUrl(), accessToken, readDeadlineMs }));

/** Forgets every sign-in, for a test that changes the server under the app. */
export function forgetServiceTokens(): void {
  tokens.clear();
}
