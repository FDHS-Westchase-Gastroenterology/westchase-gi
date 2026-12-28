import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { afterEach, describe, it } from "node:test";

import {
  credentialNames,
  OPERATOR_IDENTITIES,
  SERVICE_IDENTITIES,
  WORKER_IDENTITIES,
} from "@/platform/medplum/clients";
import { medplumBaseUrl, standInFor } from "@/platform/medplum/settings";
import { localFixturesEnabled } from "@/platform/session/dev-sign-in";

import { portalEnvironment, takeLocalSettings } from "../../../scripts/dev/settings";
import { workRound } from "../../../scripts/dev/workers";
import { openMailSink } from "../../support/mail-sink";
import { startMedplum } from "../../support/medplum";

const { inviteAccount } = await import("@/domains/staff/server/management");

const before = { ...process.env };
afterEach(() => {
  for (const name of Object.keys(process.env)) Reflect.deleteProperty(process.env, name);
  Object.assign(process.env, before);
});

void describe("the local portal", () => {
  for (const name of ["staging", "production", "Development", "preview"]) {
    void it(`does not exist with APP_ENV=${name}`, () => {
      const env = {
        APP_ENV: name,
        MEDPLUM_BASE_URL: "http://127.0.0.1:8103",
        WGI_DYNAMODB_ENDPOINT: "http://127.0.0.1:8000",
      };
      assert.throws(() => medplumBaseUrl(env), /must use https/u);
      assert.equal(standInFor("WGI_DYNAMODB_ENDPOINT", env), null);
      Object.assign(process.env, env, { WGI_LOCAL_FIXTURES: "enabled" });
      assert.equal(localFixturesEnabled(), false);
      assert.throws(() => {
        takeLocalSettings(3000);
      }, /does not run with APP_ENV/u);
    });
  }

  void it("ends before it starts anything when the environment is not a developer's", () => {
    const { status, stderr, stdout } = spawnSync(
      process.execPath,
      ["--import", "./test/register.mjs", "scripts/dev/main.ts"],
      { encoding: "utf8", env: { ...process.env, APP_ENV: "production" } },
    );
    assert.equal(status, 1);
    assert.match(stderr, /does not run with APP_ENV=production/u);
    assert.equal(stdout, "");
  });

  void it("takes none of the settings that lead somewhere real", () => {
    process.env.MEDPLUM_BASE_URL = "https://records.example.test";
    process.env.MEDPLUM_OPERATOR_PASSWORD = "somebody's";
    process.env.WGI_SESSIONS_TABLE = "wgi-prod-sessions";
    takeLocalSettings(3000);
    assert.equal(process.env.MEDPLUM_BASE_URL, "http://127.0.0.1:13000/");
    assert.equal(process.env.MEDPLUM_OPERATOR_PASSWORD, undefined);
    assert.equal(process.env.WGI_SESSIONS_TABLE, "wgi-local-sessions");
  });

  void it("gives the web process the web process's identities alone", () => {
    for (const identity of [...SERVICE_IDENTITIES, ...WORKER_IDENTITIES, ...OPERATOR_IDENTITIES]) {
      process.env[credentialNames(identity).clientSecret] = "secret";
    }
    const env = portalEnvironment();
    const secretOf = (identity: Parameters<typeof credentialNames>[0]) =>
      env[credentialNames(identity).clientSecret];
    for (const identity of SERVICE_IDENTITIES) assert.equal(secretOf(identity), "secret");
    for (const identity of [...WORKER_IDENTITIES, ...OPERATOR_IDENTITIES]) {
      assert.equal(secretOf(identity), "");
    }
  });

  void it("carries out what a scheduled job would, such as an invitation", async (t) => {
    const admin = await (await startMedplum()).staff("admin", "Avery Admin");
    const sink = await openMailSink();
    t.after(sink.close);
    const invitation = { email: "quinn@mock.com", role: "staff" };
    assert.deepEqual(await inviteAccount(admin, invitation), { ok: true });
    await workRound();
    assert.deepEqual(
      sink.messages.map(({ to }) => to),
      ["quinn@mock.com"],
    );
  });
});
