"use client";

import { toast } from "@ui-sdk/react/toast";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { showUndoToast } from "@/design/ui/undo-toast";
import { applySettingsCommand } from "@/domains/scheduling/actions";
import type {
  SettingsCommand,
  SettingsCommandOutcome,
} from "@/domains/scheduling/contract/settings-contracts";
import { settingsFailureMessage } from "@/domains/scheduling/hours";
import { confirmSave } from "@/portal/parts/shell/feedback/confirm-save";

import { learnVersion, withVersion } from "./part-versions";
import type { PartVersions } from "./part-versions";

/* Settings applies each change as it is made (issue #352), so a quick run of
   edits must land in order on the versions they build on. Every command goes
   through one queue: it waits until it is known how the one before it ended
   (confirm-save.ts), and it names the newest version this page has seen for
   the part it changes (part-versions.ts). A change that can be reversed
   confirms in the shared Undo toast, whose Undo is the inverse command sent
   through the same queue. */

export interface SettingsUndo {
  /** "Infusion therapy is turned off". */
  readonly headline: string;
  /** What the change means, or null. */
  readonly detail: string | null;
  /** The command that puts it back. Its expected version is filled in when it is sent. */
  readonly inverse: SettingsCommand;
  /** A run of edits to one thing ("hours:<provider>"): a new toast in the slot replaces the
      last one, whose Undo the new toast's inverse already covers one step back. */
  readonly slot?: string;
  /** Runs once the inverse is applied, for a view that holds its own copy of what changed. */
  readonly onUndone?: () => void;
}

interface SendOptions {
  readonly undo?: SettingsUndo;
  /** Say failures in a toast (the default), or leave them to the caller. */
  readonly quiet?: boolean;
}

async function deliver(command: SettingsCommand): Promise<SettingsCommandOutcome> {
  if (!("dryRun" in command) || !command.dryRun)
    return confirmSave(async (idempotencyKey) => applySettingsCommand({ idempotencyKey, command }));
  try {
    return await applySettingsCommand({ idempotencyKey: crypto.randomUUID(), command });
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

export type SettingsSend = ReturnType<typeof useSettingsCommand>;

export function useSettingsCommand() {
  const router = useRouter();
  const [known] = useState(() => new Map<string, PartVersions>());
  const queue = useRef<Promise<unknown> | undefined>(undefined);
  const [slots] = useState(() => new Map<string, string>());

  async function run(command: SettingsCommand): Promise<SettingsCommandOutcome> {
    const next = (queue.current ?? Promise.resolve()).then(
      async (): Promise<SettingsCommandOutcome> => {
        const sent = withVersion(command, known);
        const outcome = await deliver(sent);
        if (outcome.ok && outcome.dryRun !== true) learnVersion(known, sent, outcome.version);
        return outcome;
      },
    );
    queue.current = next;
    return next;
  }

  /** Sends one change; says a refusal and re-reads the page. */
  async function send(
    command: SettingsCommand,
    options: Readonly<SendOptions> = {},
  ): Promise<SettingsCommandOutcome> {
    const outcome = await run(command);
    if (!outcome.ok) {
      if (options.quiet !== true) toast.error(settingsFailureMessage(outcome.code));
      router.refresh();
      return outcome;
    }
    if (outcome.dryRun === true) return outcome;
    const { undo } = options;
    if (undo !== undefined) {
      const previous = undo.slot === undefined ? undefined : slots.get(undo.slot);
      if (previous !== undefined) toast.dismiss(previous);
      const id = showUndoToast({
        headline: undo.headline,
        detail: undo.detail,
        undo: async () => {
          const reversed = await run(undo.inverse);
          if (reversed.ok) undo.onUndone?.();
          return reversed.ok
            ? { ok: true, message: "Undone." }
            : { ok: false, message: settingsFailureMessage(reversed.code) };
        },
        onSettled: () => {
          router.refresh();
        },
      });
      if (undo.slot !== undefined) slots.set(undo.slot, id);
    }
    router.refresh();
    return outcome;
  }

  return send;
}
