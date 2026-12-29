import { readFileSync } from "node:fs";
import { deserialize } from "node:v8";
import { gunzipSync } from "node:zlib";

import type { AccessPolicy } from "@medplum/fhirtypes";

import type { LocalStore } from "./repository";
import { LocalMedplum } from "./server";

/* Loaded only from the server-side preview bundle. Tokens belong to this instance alone; the app
   supplies a policy name, not a credential for any external service. */
interface Snapshot extends Pick<LocalStore, "resources" | "history"> {
  projectId: string;
  policies: Map<string, AccessPolicy>;
}

// This is our own build artifact. Check its envelope without copying thousands of FHIR records.
function isSnapshot(value: unknown): value is Snapshot {
  return (
    typeof value === "object" &&
    value !== null &&
    "resources" in value &&
    value.resources instanceof Map &&
    "history" in value &&
    value.history instanceof Map &&
    "policies" in value &&
    value.policies instanceof Map &&
    "projectId" in value &&
    typeof value.projectId === "string"
  );
}

const snapshot: unknown = deserialize(
  gunzipSync(readFileSync(new URL("../practice.gz", import.meta.url))),
);
if (!isSnapshot(snapshot)) throw new Error("Invalid preview practice");
const { policies } = snapshot;
const server = new LocalMedplum(snapshot.projectId);
Object.assign(server.store, { resources: snapshot.resources, history: snapshot.history });
const tokens = new Map<string, string>();

export async function answer(request: Request, identity: string): Promise<Response> {
  const policy = policies.get(identity);
  if (!policy || !new URL(request.url).pathname.startsWith("/fhir/R4")) {
    return new Response(null, { status: 403 });
  }
  const token = tokens.get(identity) ?? server.tokenWith(policy, Infinity);
  tokens.set(identity, token);
  request.headers.set("authorization", `Bearer ${token}`);
  return server.handle(request);
}
