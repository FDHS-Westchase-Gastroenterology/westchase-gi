/* A workstation somebody walked away from still shows patients. The server ends the sign-in after
   a while without a request, but it cannot clear the screen, and it cannot tell a person who is
   typing from one who has left. So the page watches for both. */

/** What a page does as its person goes quiet, comes back, or stays away. */
export interface IdleReplies {
  /** Close to the limit: say so, while there is time to stay. */
  readonly onWarn: () => void;
  /** They came back after the warning. */
  readonly onReturn: () => void;
  /** They have been at work for a while without the server hearing of it. */
  readonly onWorking: () => void;
  readonly onIdle: () => void;
}

const LOOK_MS = 5000;
const WARN_MS = 2 * 60_000;
const SIGNS = ["keydown", "pointerdown", "pointermove", "wheel"] as const;
/** The portal's tabs share one sign-in, so work in one of them is work in all of them. */
const CHANNEL = "portal-at-work";

/** Watches one page until the function it returns is called. */
export function watchIdle(
  page: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  limitMs: number,
  replies: IdleReplies,
): () => void {
  const warnMs = Math.min(WARN_MS, limitMs / 2);
  const tabs = new BroadcastChannel(CHANNEL);
  let seenAt = Date.now();
  let toldAt = seenAt;
  let servedAt = seenAt;
  let warned = false;
  let over = false;

  const end = () => {
    over = true;
    replies.onIdle();
  };
  const seen = () => {
    if (over) return;
    const now = Date.now();
    // A laptop that slept through the limit wakes to a touch: that is not staying.
    if (now - seenAt >= limitMs) {
      end();
      return;
    }
    seenAt = now;
    if (!warned) return;
    warned = false;
    replies.onReturn();
  };
  const here = () => {
    seen();
    const now = Date.now();
    if (over || now - toldAt < LOOK_MS) return;
    toldAt = now;
    tabs.postMessage(null);
  };
  const look = () => {
    if (over) return;
    const now = Date.now();
    const quiet = now - seenAt;
    if (quiet >= limitMs) {
      end();
    } else if (quiet >= limitMs - warnMs) {
      if (warned) return;
      warned = true;
      replies.onWarn();
    } else if (seenAt > servedAt && now - servedAt >= limitMs / 2) {
      servedAt = now;
      replies.onWorking();
    }
  };

  for (const sign of SIGNS) page.addEventListener(sign, here, { capture: true, passive: true });
  tabs.addEventListener("message", seen);
  const timer = setInterval(look, LOOK_MS);
  return () => {
    over = true;
    clearInterval(timer);
    tabs.close();
    for (const sign of SIGNS) page.removeEventListener(sign, here, { capture: true });
  };
}
