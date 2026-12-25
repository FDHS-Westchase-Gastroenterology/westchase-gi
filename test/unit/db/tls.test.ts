import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { describe, it } from "node:test";

import { SUPABASE_ROOT_CA } from "@/platform/database/supabase-root-ca";

const DAY_MS = 24 * 60 * 60 * 1000;

void describe("the pinned Supabase root", () => {
  const root = new X509Certificate(SUPABASE_ROOT_CA);

  void it("is the certificate authority its comment names", () => {
    assert.equal(
      root.fingerprint256,
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
    );
    assert.equal(root.subject.split("\n").at(-1), "CN=Supabase Root 2021 CA");
    assert.equal(root.ca, true);
    assert.equal(root.checkIssued(root), true);
    assert.equal(root.verify(root.publicKey), true);
  });

  void it("stays valid for at least 90 more days", () => {
    assert.ok(
      new Date(root.validTo).getTime() - Date.now() > 90 * DAY_MS,
      `Supabase Root 2021 CA expires ${root.validTo}; take its replacement from the project's ` +
        "Database settings and update src/platform/database/supabase-root-ca.ts",
    );
  });
});
