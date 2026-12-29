import assert from "node:assert/strict";

import { openSetupLink } from "@/domains/staff/server/setup-links";
import type { SendPortalEmail } from "@/platform/email/email";
import { connectAs } from "@/platform/medplum/clients";
import { FhirReader } from "@/platform/medplum/search";
import {
  exchangeCode,
  newVerifier,
  proveFactor,
  setPassword,
  startSignIn,
} from "@/platform/session/identity-provider";
import type { SignInStep, TokenPair } from "@/platform/session/identity-provider";
import { readMembers } from "@/platform/session/member";
import type { Member } from "@/platform/session/member";
import type { PasswordAuthFlow } from "@/platform/session/password-flow";

import { totpCode, keyInSetupUri } from "../../medplum/local/totp";
import { carryOutChanges } from "../../workers/account-admin/changes";
import type { AccountRound } from "../../workers/account-admin/changes";

/* What the tests of accounts share: an email provider that keeps what it is given, a round of the
   account worker, and signing in at the account system the way the portal does. */

type Message = Parameters<SendPortalEmail>[0];

export interface Mailbox {
  readonly messages: Message[];
  readonly send: SendPortalEmail;
  /** The setup link in the last message, and the secret in it. */
  readonly lastLink: () => { readonly token: string; readonly type: string };
}

export function openMailbox(): Mailbox {
  const messages: Message[] = [];
  return {
    messages,
    send: async (message) => {
      messages.push(message);
      return Promise.resolve({
        status: "accepted",
        provider: "test",
        providerMessageId: String(messages.length),
      });
    },
    lastLink() {
      const link = /https:\S+/u.exec(messages.at(-1)?.text ?? "")?.[0] ?? "https://nowhere.test/";
      const fragment = new URLSearchParams(new URL(link).hash.slice(1));
      return { token: fragment.get("token") ?? "", type: fragment.get("type") ?? "" };
    },
  };
}

/** One round of the account worker, `later` milliseconds from now by its own clock. */
export const workerRound = async (mailbox: Mailbox, later = 0): Promise<AccountRound> =>
  carryOutChanges({
    sendEmail: mailbox.send,
    until: Date.now() + 10 * 60_000,
    now: () => new Date(Date.now() + later),
  });

export async function memberWith(email: string): Promise<Member | null> {
  const members = await readMembers(new FhirReader(await connectAs("members")));
  return members.find((member) => member.email === email) ?? null;
}

/** The first step at the account system, with the verifier the last step needs. */
export async function passwordStep(
  email: string,
  password: string,
): Promise<{ readonly step: SignInStep; readonly verifier: string }> {
  const { verifier, challenge } = newVerifier();
  return { step: await startSignIn({ email, password }, challenge), verifier };
}

/** Signs somebody in who has no authenticator yet, and returns their tokens and their new key. */
export async function enrollAndSignIn(
  email: string,
  password: string,
): Promise<{ readonly tokens: TokenPair; readonly key: string }> {
  const { step, verifier } = await passwordStep(email, password);
  if (step.kind !== "enroll") throw new Error(`Expected to enroll, not ${step.kind}`);
  const key = keyInSetupUri(step.setupUri);
  const proven = await proveFactor(step.login, totpCode(key));
  if (proven.kind !== "granted") throw new Error(`The code led to ${proven.kind}`);
  const tokens = await exchangeCode(proven.code, verifier);
  if (tokens === null) throw new Error("The code bought no tokens");
  return { tokens, key };
}

/** Opens the link that was mailed last, and chooses a password with it. */
export async function openMailedLink(
  mailbox: Mailbox,
  type: PasswordAuthFlow,
  password: string,
): Promise<void> {
  const link = mailbox.lastLink();
  assert.equal(link.type, type);
  const opened = await openSetupLink(type, link.token);
  assert.ok(opened, "the mailed link opens");
  assert.equal(await setPassword(opened.grant, password), true);
}
