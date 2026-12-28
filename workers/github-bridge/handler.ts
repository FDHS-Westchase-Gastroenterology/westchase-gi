import { bridgeCommandSchema } from "@/domains/website/contract/github-bridge";
import type { BridgeReply } from "@/domains/website/contract/github-bridge";
import { askGitHubDirectly } from "@/domains/website/server/github";

import { loadSettings } from "../settings";

/* The GitHub bridge's entry point: a function outside the clinic's private network that holds the
   key of the practice's GitHub App and nothing else. The portal's server is the only caller. What
   it may ask is a short fixed list, checked again here, and nothing about a patient fits in it. */

await loadSettings();

export const handler = async (event: unknown): Promise<BridgeReply> => {
  // Refused before anything is sent. The reason stays out of the log, with the input.
  const command = bridgeCommandSchema.safeParse(event);
  if (!command.success) throw new Error("The GitHub bridge does not do that");
  return askGitHubDirectly(command.data);
};
