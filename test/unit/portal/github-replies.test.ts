import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { before, describe, it } from "node:test";

import { openGitHubMaintainerSession } from "@/domains/website/server/integrations";
import type { Json, JsonObject } from "@/platform/json";

/* What the portal refuses to believe about who may change the website, whatever GitHub answers. */

const OWNER = { id: 305283597, login: "FDHS-Westchase-Gastroenterology" };
const REPOSITORY = "/repos/FDHS-Westchase-Gastroenterology/westchase-gi";
const INSTALLATION = {
  account: { ...OWNER, type: "User" },
  target_type: "User",
  repository_selection: "selected",
  suspended_at: null,
  permissions: { administration: "write" },
};
const IDENTITY = {
  id: 1289668601,
  full_name: "FDHS-Westchase-Gastroenterology/westchase-gi",
  owner: OWNER,
};
const REPLIES: JsonObject = {
  "/app/installations/22": INSTALLATION,
  "/app/installations/22/access_tokens": { token: "ghs_unit" },
  [REPOSITORY]: IDENTITY,
  [`${REPOSITORY}/collaborators`]: [
    { ...OWNER, role_name: "admin" },
    { id: 7, login: "ann", role_name: "write" },
  ],
  [`${REPOSITORY}/invitations`]: [{ id: 70, invitee: { id: 8, login: "bob" } }],
};

const refused: readonly (readonly [string, string, Json])[] = [
  [
    "another account's installation",
    "/app/installations/22",
    { ...INSTALLATION, account: { ...OWNER, id: 1, type: "User" } },
  ],
  [
    "a suspended installation",
    "/app/installations/22",
    { ...INSTALLATION, suspended_at: "2026-01-01T00:00:00Z" },
  ],
  ["an empty token", "/app/installations/22/access_tokens", { token: "" }],
  ["a namesake repository", REPOSITORY, { ...IDENTITY, id: 1 }],
  ["a page that is not a list", `${REPOSITORY}/collaborators`, {}],
  [
    "a second administrator",
    `${REPOSITORY}/collaborators`,
    [{ id: 7, login: "ann", role_name: "admin" }],
  ],
  [
    "an owner row without a login",
    `${REPOSITORY}/collaborators`,
    [{ id: OWNER.id, role_name: "admin" }],
  ],
  ["an invitation to nobody", `${REPOSITORY}/invitations`, [{ id: 70, invitee: null }]],
];

void describe("GitHub maintainer replies", () => {
  before(() => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    process.env.PORTAL_GITHUB_APP_ID = "11";
    process.env.PORTAL_GITHUB_APP_INSTALLATION_ID = "22";
    process.env.PORTAL_GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  });

  void it("lists maintainers and invitations, leaving out the owner", async (t) => {
    t.mock.method(globalThis, "fetch", async (url: string) =>
      Promise.resolve(Response.json(REPLIES[new URL(url).pathname])),
    );
    const { initial } = await openGitHubMaintainerSession();
    assert.deepEqual(initial.maintainers, [{ userId: 7, login: "ann" }]);
    assert.deepEqual(initial.invitations, [{ invitationId: 70, userId: 8, login: "bob" }]);
  });

  for (const [name, path, reply] of refused) {
    void it(`refuses ${name}`, async (t) => {
      const replies = { ...REPLIES, [path]: reply };
      t.mock.method(globalThis, "fetch", async (url: string) =>
        Promise.resolve(Response.json(replies[new URL(url).pathname])),
      );
      await assert.rejects(openGitHubMaintainerSession(), {
        status: null,
        kind: "invalid_response",
      });
    });
  }
});
