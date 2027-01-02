import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { askGitHubDirectly } from "@/domains/website/server/github";
import type { Json } from "@/platform/json";

import { IDENTITY, INSTALLATION, openGitHub, PATHS } from "../../support/github";
import type { FakeGitHub } from "../../support/github";
import { preserveEnv } from "../../support/process";

/* What the portal refuses to believe about who may change the website, whatever GitHub answers. */

preserveEnv();

const refused: readonly (readonly [string, string, Json])[] = [
  [
    "another account's installation",
    PATHS.installation,
    { ...INSTALLATION, account: { ...INSTALLATION.account, id: 1 } },
  ],
  [
    "a suspended installation",
    PATHS.installation,
    { ...INSTALLATION, suspended_at: "2026-01-01T00:00:00Z" },
  ],
  ["an empty token", PATHS.token, { token: "" }],
  ["a namesake repository", PATHS.repository, { ...IDENTITY, id: 1 }],
  ["a page that is not a list", PATHS.collaborators, {}],
  ["a second administrator", PATHS.collaborators, [{ id: 7, login: "ann", role_name: "admin" }]],
  [
    "an owner row without a login",
    PATHS.collaborators,
    [{ id: IDENTITY.owner.id, role_name: "admin" }],
  ],
  ["an invitation to nobody", PATHS.invitations, [{ id: 70, invitee: null }]],
];

void describe("GitHub maintainer replies", () => {
  let github: FakeGitHub;
  beforeEach(() => {
    github = openGitHub();
  });
  afterEach(() => {
    github.close();
  });

  void it("lists maintainers and invitations, leaving out the owner", async () => {
    assert.deepEqual(await askGitHubDirectly({ operation: "prepare", username: "Cleo" }), {
      ok: true,
      snapshot: {
        management: "ready",
        maintainers: [{ userId: 7, login: "ann" }],
        invitations: [{ invitationId: 80, userId: 8, login: "bob" }],
      },
      target: { userId: 9, login: "cleo" },
      status: null,
    });
  });

  void it("lists what it may see while the owner has not approved more", async () => {
    github.replies.set(PATHS.installation, { ...INSTALLATION, permissions: {} });
    const read = await askGitHubDirectly({ operation: "read" });
    assert.deepEqual(read.ok && read.snapshot, {
      management: "permission_upgrade_required",
      maintainers: [{ userId: 7, login: "ann" }],
      invitations: null,
    });
    assert.deepEqual(await askGitHubDirectly({ operation: "revoke", login: "ann" }), {
      ok: false,
      failed: "connection",
      status: 403,
    });
    assert.deepEqual(github.changes, []);
  });

  void it("does nothing with half a configuration, and says when there is none", async () => {
    process.env.PORTAL_GITHUB_APP_ID = "";
    const half = await askGitHubDirectly({ operation: "read" });
    assert.deepEqual(half, { ok: false, failed: "connection", status: null });
    process.env.PORTAL_GITHUB_APP_INSTALLATION_ID = "";
    process.env.PORTAL_GITHUB_APP_PRIVATE_KEY = "";
    const none = await askGitHubDirectly({ operation: "read" });
    assert.deepEqual(none, { ok: false, failed: "configuration", status: null });
  });

  for (const [name, path, reply] of refused) {
    void it(`refuses ${name}`, async () => {
      github.replies.set(path, reply);
      assert.deepEqual(await askGitHubDirectly({ operation: "prepare", username: null }), {
        ok: false,
        failed: "connection",
        status: null,
      });
    });
  }
});
