import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";

import { credentialNames, forgetServiceTokens } from "@/platform/medplum/clients";
import { extInstant, extString, isRecord, otherExtensions } from "@/platform/medplum/fhir";
import { RECORD } from "@/platform/medplum/names";
import { readiness } from "@/platform/readiness";

import { startMedplum } from "../../support/medplum";
import type { TestMedplum } from "../../support/medplum";

let medplum: TestMedplum;
/** Each look is made later than what an earlier one may still answer for. */
let clock = 0;
const lookAgain = async () => {
  clock += 60_000;
  return readiness(clock);
};
const before = { ...process.env };
const errors: string[] = [];
const report = console.error;

beforeEach(async () => {
  Object.assign(process.env, { APP_ENV: "development", SES_FROM: "portal@mock.com" });
  medplum = await startMedplum();
  errors.length = 0;
  console.error = (...parts: readonly unknown[]) => {
    errors.push(parts.join(" "));
  };
});

afterEach(() => {
  console.error = report;
  for (const name of Object.keys(process.env)) {
    if (!(name in before)) Reflect.deleteProperty(process.env, name);
  }
  Object.assign(process.env, before);
});

const WHOLE = {
  ready: true,
  settings: true,
  identities: true,
  project: true,
  definitions: true,
  tables: true,
  held: false,
};

/** Gives the practice revision another value for one of its marks. */
async function mark(name: string, extension: ReturnType<typeof extString>) {
  const revision = (await medplum.records.all("Basic")).find((basic) =>
    isRecord(basic, RECORD.revision),
  );
  assert.ok(revision);
  await medplum.records.update({
    ...revision,
    extension: [...otherExtensions(revision, [name]), ...extension],
  });
}

void describe("whether the portal is ready", () => {
  void it("is, with its settings, identities, project, definitions and tables", async () => {
    assert.deepEqual(await lookAgain(), WHOLE);
    assert.deepEqual(errors, []);
  });

  void it("is not without a setting, and says which", async () => {
    delete process.env.SESSION_ENCRYPTION_KEY;
    assert.deepEqual(await lookAgain(), { ...WHOLE, ready: false, settings: false });
    assert.match(errors.join("\n"), /SESSION_ENCRYPTION_KEY is not set/u);
  });

  void it("is not when one identity is refused, and never repeats its secret", async () => {
    process.env[credentialNames("billing").clientSecret] = "not-the-secret";
    forgetServiceTokens();
    assert.deepEqual(await lookAgain(), { ...WHOLE, ready: false, identities: false });
    assert.doesNotMatch(errors.join("\n"), /not-the-secret/u);
  });

  void it("is not in another project than the one it was given", async () => {
    process.env.MEDPLUM_PROJECT_ID = randomUUID();
    assert.deepEqual(await lookAgain(), { ...WHOLE, ready: false, project: false });
  });

  void it("is not with the definitions of another version of the app", async () => {
    await mark("definitions-digest", extString("definitions-digest", "0".repeat(64)));
    assert.deepEqual(await lookAgain(), { ...WHOLE, ready: false, definitions: false });
  });

  void it("is while an operator holds writes, and says so", async () => {
    await mark("writes-held-at", extInstant("writes-held-at", new Date().toISOString()));
    assert.deepEqual(await lookAgain(), { ...WHOLE, held: true });
  });

  void it("knows nothing of the project while Medplum does not answer", async () => {
    forgetServiceTokens();
    medplum.interfere(async () => Promise.reject(new TypeError("fetch failed")));
    assert.deepEqual(await lookAgain(), {
      ...WHOLE,
      ready: false,
      identities: false,
      project: false,
      definitions: false,
    });
  });

  void it("is not while a table does not answer", async () => {
    Reflect.deleteProperty(process.env, "WGI_LOCAL_FIXTURES");
    assert.deepEqual(await lookAgain(), { ...WHOLE, ready: false, tables: false });
  });

  void it("looks once for everybody who asks at the same time", async () => {
    let asked = 0;
    medplum.interfere(async (_request, forward) => {
      asked += 1;
      return forward();
    });
    clock += 60_000;
    await Promise.all([readiness(clock), readiness(clock), readiness(clock + 1000)]);
    const once = asked;
    assert.ok(once > 0);
    await readiness(clock + 4999);
    assert.equal(asked, once);
    await readiness(clock + 5000);
    assert.ok(asked > once);
  });
});
