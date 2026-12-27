import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { portalUrl } from "@/platform/http/portal-url";
import type { PasswordGrant } from "@/platform/session/identity-provider";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";
import { issue, redeem } from "@/platform/store/confirmations";
import { open, seal } from "@/platform/store/sealed";
import { table } from "@/platform/store/stores";
import { isLive, secondsAt } from "@/platform/store/table";

/* The links that let someone choose a password. Medplum's own right to set it, the grant, stays
   sealed in the server's store; the link carries a secret of ours that opens it once. A new grant
   replaces the person's last one, and with it every link that was sent for that. */

/** How long an invitation or a reset link works. */
const VALID_SECONDS = 60 * 60;

const PURPOSE = {
  invite: "staff-invitation",
  recovery: "password-reset",
} as const satisfies Record<PasswordAuthFlow, string>;

const grantSchema = z.object({
  id: z.string(),
  secret: z.string(),
  flow: z.enum(["invite", "recovery"]),
});
const subjectSchema = z.object({ member: z.string(), grant: z.string() });

const keyOf = (memberId: string) => ({
  tokenHash: createHash("sha256").update("wgi:setup-grant:v1\0").update(memberId).digest("hex"),
});

/** Keeps a new grant for a person in place of the one before. */
export async function keepGrant(
  memberId: string,
  flow: PasswordAuthFlow,
  grant: PasswordGrant,
): Promise<void> {
  const key = keyOf(memberId);
  await table("confirmations").remove(key);
  await table("confirmations").create(key, {
    purpose: "setup-grant",
    grant: seal(JSON.stringify({ ...grant, flow }), key.tokenHash, "SETUP_ENCRYPTION"),
    expiresAt: secondsAt(Date.now()) + VALID_SECONDS,
  });
}

async function readGrant(memberId: string): Promise<z.output<typeof grantSchema> | null> {
  const key = keyOf(memberId);
  const item = await table("confirmations").get(key);
  if (!isLive(item, secondsAt(Date.now())) || typeof item.grant !== "string") return null;
  const text = open(item.grant, key.tokenHash, "SETUP_ENCRYPTION");
  if (text === null) return null;
  const parsed: unknown = JSON.parse(text);
  return grantSchema.parse(parsed);
}

/** Ends whatever setup a person had open: every link sent for it stops working. */
export async function dropGrant(memberId: string): Promise<void> {
  await table("confirmations").remove(keyOf(memberId));
}

/** A new link for the person's current grant, or null when there is none that still works. */
export async function issueSetupLink(memberId: string): Promise<string | null> {
  const page = portalUrl("/admin/auth/confirm");
  const grant = await readGrant(memberId);
  if (page === null || grant === null) return null;
  const token = await issue(
    { purpose: PURPOSE[grant.flow], validSeconds: VALID_SECONDS },
    JSON.stringify({ member: memberId, grant: grant.id }),
  );
  const link = new URL(page);
  link.hash = new URLSearchParams({ token, type: grant.flow }).toString();
  return link.toString();
}

/** What a link opens. It works once, whether or not the password is then changed. */
export async function openSetupLink(
  flow: PasswordAuthFlow,
  token: string,
): Promise<{ readonly memberId: string; readonly grant: PasswordGrant } | null> {
  const subject = await redeem(PURPOSE[flow], token);
  if (subject === null) return null;
  const parsed: unknown = JSON.parse(subject);
  const { member, grant: grantId } = subjectSchema.parse(parsed);
  const grant = await readGrant(member);
  if (grant === null || grant.id !== grantId || grant.flow !== flow) return null;
  return { memberId: member, grant: { id: grant.id, secret: grant.secret } };
}
