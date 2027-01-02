import { copyFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serialize } from "node:v8";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";

import { connectAs, SERVICE_IDENTITIES } from "@/platform/medplum/clients";
import { FhirReader } from "@/platform/medplum/search";
import { requiredSetting } from "@/platform/medplum/settings";
import { isVercelPreview } from "@/platform/preview/environment";
import { readMembers } from "@/platform/session/member";

import { definitionFiles } from "../../medplum/local/definitions";
import { listen } from "../../medplum/local/listen";
import { LocalMedplum } from "../../medplum/local/server";
import { readPolicies } from "../../medplum/operator/definitions";
import { openPractice } from "./practice";
import { SIGN_IN, takeLocalSettings } from "./settings";

/* Import the fictional practice once per deployment, not once per cold start. Each function boots
   from the same starting records, practitioner IDs, and cookie key, and shares mutations through
   durable preview Blob storage when configured. */
const folder = "build/preview";

async function prepare(): Promise<void> {
  // This child process seeds a local server, never the deployed app's services.
  Reflect.deleteProperty(process.env, "VERCEL");
  process.env.APP_ENV = "development";
  takeLocalSettings(3000);
  process.env.WGI_LOCAL_FIXTURES = "enabled";
  const server = new LocalMedplum();
  const listener = await listen(0, async (request) => server.handle(request));
  process.env.MEDPLUM_BASE_URL = listener.url;
  try {
    await openPractice(server, { profile: "full", seed: "westchase-demo-v1", now: new Date() });
    const members = await readMembers(new FhirReader(await connectAs("members")));
    const admin = members.find((member) => member.email === SIGN_IN.administrator);
    if (admin?.role !== "admin" || !admin.active)
      throw new Error("Missing fictional administrator");
    // No intake key: public submissions must not end up in a shared demo.
    const keys = ["SESSION_ENCRYPTION_KEY", "RATE_LIMIT_HMAC_KEY", "WORKFLOW_COMMAND_HMAC_KEY"];
    const settings = {
      ...Object.fromEntries(keys.map((name) => [name, requiredSetting(name)])),
      APP_ENV: "preview",
      MEDPLUM_BASE_URL: "https://preview.invalid/",
      MEDPLUM_PROJECT_ID: server.accounts.projectId,
      PREVIEW_MEMBER_ID: admin.id,
    };
    const policies = readPolicies();
    const allowed = [...SERVICE_IDENTITIES, "portal-administrator"];
    const { resources, history, deletions } = server.store;
    // The preview has no account system, operators or workers.
    for (const type of ["User", "ClientApplication", "ProjectMembership"]) {
      resources.delete(type);
      history.delete(type);
    }
    const snapshot = {
      projectId: server.accounts.projectId,
      resources,
      history,
      deletions,
      policies: new Map(allowed.map((name) => [name, policies.get(name)])),
    };
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "settings.json"), JSON.stringify(settings));
    writeFileSync(join(folder, "practice.gz"), gzipSync(serialize(snapshot)));
  } finally {
    await listener.close();
  }

  // Keep the local router and its on-disk definitions out of the normal Next.js bundle.
  await build({
    entryPoints: ["medplum/local/preview.ts"],
    outfile: join(folder, "local/server.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    banner: {
      // @vercel/blob pulls in CommonJS helpers (e.g. @vercel/oidc) that call require() on Node built-ins.
      js: 'import { createRequire as __wgiCreateRequire } from "node:module"; const require = __wgiCreateRequire(import.meta.url);',
    },
  });
  cpSync("medplum/definitions", join(folder, "definitions"), { recursive: true });
  mkdirSync(join(folder, "fhir/r4"), { recursive: true });
  const { root, files } = definitionFiles();
  for (const file of files) {
    copyFileSync(join(root, file), join(folder, file));
  }
}

// The proxy tracer must not pick up output left over from an earlier preview build.
rmSync(folder, { recursive: true, force: true });
if (isVercelPreview()) await prepare();
