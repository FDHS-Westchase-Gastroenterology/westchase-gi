import { sendPortalEmail } from "@/platform/email/email-provider";

import { loadSettings } from "../settings";
import { carryOutChanges, guardAccounts } from "./changes";
import type { AccountRound } from "./changes";

/* The account worker's entry point. A schedule starts it every minute, and nothing else can: it
   takes no instructions from its event, only from the changes the portal has written down. */

/** Kept back from the time the platform allows, for the change that is being recorded. */
const MARGIN_MS = 5000;

await loadSettings();

export const handler = async (
  _event: unknown,
  context: Readonly<{ getRemainingTimeInMillis: () => number }>,
): Promise<AccountRound & { readonly closed: number }> => {
  const until = Date.now() + context.getRemainingTimeInMillis() - MARGIN_MS;
  const closed = await guardAccounts();
  return { closed, ...(await carryOutChanges({ sendEmail: sendPortalEmail, until })) };
};
