"use client";

import { toast } from "@ui-sdk/react/toast";

/*
 * The undo toast (issue #351; Figma Ypf9ohpRcGWF5C9T9bSvWW, page 02, B5): a
 * change that landed, said once with an Undo beside it. The Schedule raises
 * it after a booking, a Check in or new hours, and Settings after a change
 * to a type, an office or a person. ui/toaster.tsx paints it: a mint disc,
 * the headline in bold, the detail under it, Undo as a pill and a close
 * button in the corner.
 *
 * - It offers Undo for 8 seconds, longer than a plain result, because it
 *   carries two lines and a decision; pointing at it holds it. The server
 *   keeps a change undoable for 15 minutes, but a toast held that long
 *   stacks over the schedule, so the toast leaves well before the server's
 *   window closes.
 * - While Undo is sent the button reads "Undoing…" and the toast stays;
 *   then the same toast becomes the result: what the caller's undo says, or
 *   the refusal in plain words. Either way the caller's `onSettled` runs,
 *   so the surface re-reads what is now true, and the result settles like
 *   any other toast.
 */

/** How long the toast offers Undo before it leaves on its own. */
const UNDO_VISIBLE_MS = 8_000;

export type UndoResult =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly message: string };

interface UndoToastInput {
  /** "James Okonkwo is booked". */
  readonly headline: string;
  /** "Wed, Sep 16 at 2:00 PM · Dr. John Chang, Tampa", or null. */
  readonly detail: string | null;
  /** Sends the undo once. The caller mints its idempotency key when it builds this. */
  readonly undo: () => Promise<UndoResult>;
  /** Runs after Undo is answered, landed or refused. */
  readonly onSettled: () => void;
}

/** Raise the undo toast for a change that landed; returns its toast id. */
export function showUndoToast(input: Readonly<UndoToastInput>): string {
  const id = toast.success(input.headline, {
    description: input.detail ?? undefined,
    duration: UNDO_VISIBLE_MS,
    action: {
      label: "Undo",
      dismiss: false,
      onAction: async () => {
        await answer(input, id);
      },
    },
  });
  return id;
}

/* An update merges over the toast it replaces, so the result clears the
   offer by name. A toast closed while Undo was on its way comes back to say
   how it went. */
async function answer(input: Readonly<UndoToastInput>, id: string) {
  const settled = { id, description: undefined, action: undefined };
  try {
    const result = await input.undo();
    if (result.ok) toast.success(result.message, settled);
    else toast.error(result.message, settled);
  } catch {
    toast.error("The undo couldn't be sent. Check the schedule and try again.", settled);
  } finally {
    input.onSettled();
  }
}
