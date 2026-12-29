import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { medplumBaseUrl, setting } from "@/platform/medplum/settings";
import { isVercelPreview } from "@/platform/preview/environment";
import { SESSION_COOKIE } from "@/platform/session/cookies";
import { localFixturesEnabled } from "@/platform/session/dev-sign-in";
import { memoryTable } from "@/platform/store/memory-table";

import { browser, forgetBrowser } from "../../support/browser";

const { signInToPreview } = await import("@/platform/session/preview");
const { readSession } = await import("@/platform/session/sessions");
const { endSession } = await import("@/platform/session/auth");
const before = { ...process.env };

afterEach(() => {
  forgetBrowser();
  process.env = { ...before };
});

void describe("Vercel's fictional practice", () => {
  void it("requires Vercel Preview, not just a branch, local fixture flag or APP_ENV", async () => {
    Object.assign(process.env, {
      APP_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "preview",
      WGI_LOCAL_FIXTURES: "enabled",
    });
    for (const [vercel, env, target] of [
      ["", "preview", "preview"],
      ["1", "production", "production"],
      ["1", "development", "development"],
      ["1", "preview", "staging"],
    ]) {
      Object.assign(process.env, { VERCEL: vercel, VERCEL_ENV: env, VERCEL_TARGET_ENV: target });
      assert.equal(isVercelPreview(), false);
      assert.equal(await signInToPreview("admin", "123"), false);
      assert.equal(browser.cookies.size, 0);
    }
  });

  void it("uses only the build's identity and key across instances, never real settings", async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "wgi-preview-"));
    t.after(() => {
      rmSync(cwd, { recursive: true, force: true });
    });
    const folder = join(cwd, "build/preview");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "settings.json"),
      JSON.stringify({
        APP_ENV: "preview",
        PREVIEW_MEMBER_ID: "fictional",
        MEDPLUM_BASE_URL: "https://preview.invalid/",
        SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
      }),
    );
    t.mock.method(process, "cwd", () => cwd);
    Object.assign(process.env, {
      VERCEL: "1",
      VERCEL_ENV: "preview",
      VERCEL_TARGET_ENV: "preview",
      MEDPLUM_BASE_URL: "https://real.example.test/",
      SES_FROM: "live@example.test",
      INTAKE_SUBMISSION_KEY: "real",
    });
    assert.equal(localFixturesEnabled(), true);
    assert.equal(medplumBaseUrl(), "https://preview.invalid/");
    assert.equal(setting("SES_FROM"), null);
    assert.equal(setting("INTAKE_SUBMISSION_KEY"), null);
    assert.equal(await signInToPreview("other", "123"), false);
    assert.equal(await signInToPreview("admin", "123 "), false);
    assert.equal(browser.cookies.size, 0);
    assert.equal(await signInToPreview("admin", "123"), true);
    const handle = browser.cookies.get(SESSION_COOKIE);
    assert.ok(handle !== undefined && handle !== "");
    const session = await readSession(handle, { items: memoryTable() });
    assert.equal(session?.memberId, "fictional");
    assert.equal(await readSession(`x${handle}`), null);
    assert.equal(await readSession(handle, { now: () => Date.now() + 13 * 3600_000 }), null);
    await endSession();
    assert.equal(browser.cookies.size, 0);
    process.env.VERCEL_ENV = "production";
    assert.equal(await readSession(handle, { items: memoryTable() }), null);
    assert.equal(medplumBaseUrl(), "https://real.example.test/");
  });
});
