import { z } from "zod";

/* All the portal can ask GitHub to do, and all it is told back. The portal and the bridge both
   check every message against this, so neither can be talked into anything else: there is no
   path, no permission and no repository to choose. Nothing here is about a patient. */

export const GITHUB_ACCOUNT = "FDHS-Westchase-Gastroenterology";
export const GITHUB_OWNER_ID = 305283597;
export const GITHUB_REPOSITORY_NAME = "westchase-gi";
export const GITHUB_REPOSITORY_ID = 1289668601;

const id = z.number().int().positive();

/** A GitHub username, as somebody types one. */
export const usernameSchema = z
  .string()
  .trim()
  .regex(/^(?!-)(?!.*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/);

/** Anybody but the practice, whose own access nothing here may touch. */
const targetSchema = usernameSchema.refine(
  (login) => login.toLowerCase() !== GITHUB_ACCOUNT.toLowerCase(),
);

export const bridgeCommandSchema = z.discriminatedUnion("operation", [
  /** Who can change the website, as far as the practice lets the portal see. */
  z.strictObject({ operation: z.literal("read") }),
  /** The same before a change, which needs all of it, with the account behind a username. */
  z.strictObject({ operation: z.literal("prepare"), username: usernameSchema.nullable() }),
  z.strictObject({ operation: z.literal("invite"), login: targetSchema }),
  z.strictObject({ operation: z.literal("cancel_invitation"), invitationId: id }),
  z.strictObject({ operation: z.literal("revoke"), login: targetSchema }),
]);
export type BridgeCommand = Readonly<z.output<typeof bridgeCommandSchema>>;

const maintainerSchema = z.object({ userId: id, login: z.string().min(1) }).readonly();
export type GitHubMaintainer = z.output<typeof maintainerSchema>;

const invitationSchema = z
  .object({ invitationId: id, userId: id, login: z.string().min(1) })
  .readonly();
export type GitHubMaintainerInvitation = z.output<typeof invitationSchema>;

const snapshotSchema = z
  .object({
    management: z.enum(["permission_upgrade_required", "ready"]),
    maintainers: z.array(maintainerSchema).readonly(),
    /** Null while the practice has not let the portal read them. */
    invitations: z.array(invitationSchema).readonly().nullable(),
  })
  .readonly();
export type GitHubSnapshot = z.output<typeof snapshotSchema>;

export const bridgeReplySchema = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      /** What GitHub lists now; null when it could not be read after a change was asked for. */
      snapshot: snapshotSchema.nullable(),
      /** The account behind the username that was given. */
      target: maintainerSchema.nullable(),
      /** What GitHub answered to a change; null when it was asked for none, or did not answer. */
      status: z.number().int().nullable(),
    })
    .readonly(),
  /** Nothing was changed: the connection, the list or the username stopped it before that. */
  z
    .object({
      ok: z.literal(false),
      failed: z.enum(["configuration", "connection", "username"]),
      status: z.number().int().nullable(),
    })
    .readonly(),
]);
export type BridgeReply = z.output<typeof bridgeReplySchema>;
