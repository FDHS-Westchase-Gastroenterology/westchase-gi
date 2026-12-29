import "server-only";

import { bridgeReplySchema } from "@/domains/website/contract/github-bridge";
import type { BridgeCommand, BridgeReply } from "@/domains/website/contract/github-bridge";
import { callFunction } from "@/platform/http/function-call";
import { isVercelPreview } from "@/platform/preview/environment";

import { askGitHubDirectly } from "./github";

/* The one way to GitHub. The network the portal runs in has no route there, and the portal does
   not have the key: a small function outside that network has both, and is sent one command from
   a short list at a time. Without that function only a server that is not Production may ask
   GitHub itself. */

/** Longer than the bridge may take, so its answer is not given up on while it still works. */
const DEADLINE_MS = 30_000;

/** GitHub's answer, or null when there was none: then nobody knows whether anything was done. */
export async function askGitHub(command: BridgeCommand): Promise<BridgeReply | null> {
  if (isVercelPreview()) return { ok: false, failed: "configuration", status: null };
  const bridge = process.env.WGI_GITHUB_BRIDGE_FUNCTION?.trim() ?? "";
  if (bridge === "") {
    return process.env.APP_ENV === "production"
      ? { ok: false, failed: "configuration", status: null }
      : askGitHubDirectly(command);
  }
  try {
    return bridgeReplySchema.parse(await callFunction(bridge, command, DEADLINE_MS));
  } catch (error) {
    console.error("[website] the GitHub bridge did not answer", {
      kind: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }
}
