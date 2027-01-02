import { toast } from "@ui-sdk/react/toast";

/* A change whose answer never came may still have been saved. Saying that it
   failed would invite someone to make it again, so it is asked about first:
   the same command goes out under the same key, which the server answers with
   what the first one did, or carries out if the first never arrived. Until
   that is known the caller keeps waiting, with its controls held. */

/** How long to wait before asking again, in ms. After the last one the person decides. */
const PAUSES = [1_000, 2_000, 4_000] as const;

export const CHECKING = "Checking whether this was saved…";
const UNCONFIRMED = {
  title: "This couldn't be confirmed yet",
  description: "It may already be saved. Checking again won't save it twice.",
} as const;

type Answer = { readonly ok: true } | { readonly ok: false; readonly code: string };

/** The person closed the question before it was answered: it may have been saved. */
interface Unconfirmed {
  readonly ok: false;
  readonly code: "pending";
}

async function ask<Outcome extends Answer>(send: () => Promise<Outcome>): Promise<Outcome | null> {
  try {
    const outcome = await send();
    return !outcome.ok && outcome.code === "pending" ? null : outcome;
  } catch {
    return null;
  }
}

async function pause(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Offers to ask once more; false when the person closes the toast instead. */
async function askPerson(id: string): Promise<boolean> {
  return new Promise((resolve) => {
    toast.error(UNCONFIRMED.title, {
      id,
      description: UNCONFIRMED.description,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Check again",
        dismiss: false,
        onAction: () => {
          resolve(true);
        },
      },
      onDismiss: () => {
        resolve(false);
      },
    });
  });
}

/**
 * Sends one change and answers only once it is known how it ended. `send`
 * gets the change's key, the same one every time it is asked about.
 * `follows` names the toast the caller already shows for this change, which
 * then says what is going on and is left for the caller to finish; without
 * one a toast of its own comes and goes.
 */
export async function confirmSave<Outcome extends Answer>(
  send: (idempotencyKey: string) => Promise<Outcome>,
  follows?: string,
): Promise<Outcome | Unconfirmed> {
  const key = crypto.randomUUID();
  const attempt = async () => ask(async () => send(key));
  const first = await attempt();
  if (first !== null) return first;

  const id = follows ?? `confirm-save:${key}`;
  let asking = true;
  while (asking) {
    /* An update merges over the toast it replaces, so what the question set is cleared by name. */
    toast.loading(CHECKING, {
      id,
      description: undefined,
      action: undefined,
      onDismiss: undefined,
    });
    for (const wait of PAUSES) {
      // A question that is still open is asked again after a pause, one at a time.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await pause(wait);
      const outcome = await attempt();
      if (outcome === null) continue;
      if (follows === undefined) toast.dismiss(id);
      return outcome;
    }
    asking = await askPerson(id);
  }
  return { ok: false, code: "pending" };
}
