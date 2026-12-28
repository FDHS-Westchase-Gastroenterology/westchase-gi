import { reconcile } from "@/domains/activity/server/recovery/sweep";
import { deliver } from "@/domains/notifications/server/deliveries";
import { sendPortalEmail } from "@/platform/email/email-provider";
import { portalUrl } from "@/platform/http/portal-url";

import type { LocalMedplum } from "../../medplum/local/server";
import { carryOutChanges, guardAccounts } from "../../workers/account-admin/changes";

/* The jobs that run beside the portal, on a timer of this process where a schedule starts them in
   a deployed environment. They look again soon after a record changed, and otherwise rarely. */

const LOOK_MS = 3000;
const REST_MS = 60_000;
const SWEEP_MS = 5 * 60_000;
const ROUND_MS = 20_000;

export function startWorkers(server: LocalMedplum): { readonly stop: () => void } {
  let seen: unknown = null;
  let ranAt = 0;
  let sweptAt = Date.now();
  let isBusy = false;

  async function round(): Promise<void> {
    const now = Date.now();
    const isQuiet = server.store.turn === seen && now - ranAt < REST_MS;
    if (isBusy || isQuiet) return;
    isBusy = true;
    seen = server.store.turn;
    ranAt = now;
    try {
      await guardAccounts();
      await carryOutChanges({ sendEmail: sendPortalEmail, until: now + ROUND_MS });
      await deliver({ sendEmail: sendPortalEmail, portalUrl: portalUrl("/admin") });
      if (now - sweptAt > SWEEP_MS) {
        sweptAt = now;
        await reconcile();
      }
    } catch (error) {
      console.error("[dev] a worker's round failed", error);
    } finally {
      isBusy = false;
    }
  }

  const timer = setInterval(() => void round(), LOOK_MS);
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
