"use client";

import { toast } from "@ui-sdk/react/toast";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

import { endIdleSessionAction } from "@/domains/staff/sign-in-actions";

import { watchIdle } from "./idle-watch";

const WARNING = "idle-sign-out";

/** Leaves the portal, and whatever the page still holds of it, once nobody is there. */
async function leave() {
  try {
    await endIdleSessionAction();
  } catch {
    // The server ends the sign-in by itself. What matters here is the screen.
  }
  window.location.replace("/admin/login?auth=ended");
}

/** Signs an unattended screen out, with a warning first. */
export function IdleSignOut({ limitMs }: Readonly<{ limitMs: number }>) {
  const router = useRouter();
  const stay = useEffectEvent(() => {
    router.refresh();
  });
  useEffect(
    () =>
      watchIdle(window, limitMs, {
        onWarn: () => {
          toast.warning("You’ll be signed out soon", {
            id: WARNING,
            description:
              "Nobody has used the portal for a while. Move the mouse or press a key to stay.",
            duration: Number.POSITIVE_INFINITY,
          });
        },
        onReturn: () => {
          toast.dismiss(WARNING);
          stay();
        },
        onWorking: () => {
          stay();
        },
        onIdle: () => {
          void leave();
        },
      }),
    [limitMs],
  );
  return null;
}
