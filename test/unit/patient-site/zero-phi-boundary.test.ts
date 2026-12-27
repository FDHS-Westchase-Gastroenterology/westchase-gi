// The site collects no patient information. This guards the ways it could
// Start to again: a backend, a form on a patient page, or a simulated form
// That sends or keeps what someone typed.
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

const root = resolve(import.meta.dirname, "../../..");
const RETIRED_PACKAGES = [
  "@supabase/ssr",
  "@supabase/supabase-js",
  "drizzle-orm",
  "postgres",
  "resend",
];
const RETIRED_PATHS = [
  "src/app/admin",
  "src/portal",
  "src/platform",
  "src/app/api/requests",
  "src/app/api/telemetry",
  "src/app/api/preview-environment",
  "src/app/[locale]/appointment/received",
  "supabase",
];

/** The files under `folder` that contain `pattern`. */
function filesWith(folder: string, pattern: RegExp): string[] {
  const files = globSync("**/*.{ts,tsx}", { cwd: join(root, folder) });
  assert.ok(files.length > 0, `${folder} has files to read`);
  return files.filter((file) => pattern.test(readFileSync(join(root, folder, file), "utf8")));
}

void describe("zero-PHI boundary", () => {
  void it("depends on no database, sign-in or email package", () => {
    for (const file of ["package.json", "package-lock.json"]) {
      const text = readFileSync(join(root, file), "utf8");
      for (const name of RETIRED_PACKAGES) {
        assert.ok(!text.includes(`"${name}"`), `${name} in ${file}`);
        assert.ok(!text.includes(`"node_modules/${name}"`), `${name} in ${file}`);
      }
    }
    const imports = /(?:from|import|import\()\s*["'](?:@supabase\/|drizzle-orm|postgres|resend)/u;
    assert.deepEqual(filesWith("src", imports), []);
  });

  void it("has no portal, intake, telemetry or database folder", () => {
    assert.deepEqual(
      RETIRED_PATHS.filter((path) => existsSync(join(root, path))),
      [],
    );
  });

  void it("links to nothing that was retired", () => {
    assert.deepEqual(filesWith("src", /(?:href|action|fetch\()[=\s{]*["'`]\/admin\b/u), []);
    assert.deepEqual(filesWith("src", /\/api\/(?:requests|telemetry)/u), []);
    assert.deepEqual(filesWith("src", /37276-new-pt-packet-form/u), []);
  });

  void it("puts no form or typed field on a patient page", () => {
    for (const folder of ["src/app/[locale]", "src/site/components"]) {
      assert.deepEqual(filesWith(folder, /<(?:form|input|textarea|select)\b/u), [], folder);
    }
  });

  void it("keeps the simulated forms in the page's own memory", () => {
    const leaves =
      /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|\baction=|\bmethod=|["']use server["']/u;
    for (const folder of ["src/app/preview/forms", "src/site/preview-forms"]) {
      assert.deepEqual(filesWith(folder, leaves), [], folder);
    }
  });
});
