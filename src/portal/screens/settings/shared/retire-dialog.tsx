"use client";

import { useState } from "react";
import type { ReactNode } from "react";

import { Button, PlainButton } from "@/design/ui/button";
import { DialogClose } from "@/design/ui/dialog";
import type {
  SettingsCommandOutcome,
  SettingsConflict,
} from "@/domains/scheduling/contract/settings-contracts";
import { settingsFailureMessage } from "@/domains/scheduling/hours";

import { ConflictList } from "./needs-new-time";
import { SettingsError, SettingsSheet } from "./settings-dialog";
import { appointmentCount } from "./settings-model";

/* Retiring a provider or an office (issue #352). While appointments are still booked with it,
   it lists those instead, so staff can move or cancel them first. */

const BOOKED = {
  provider: { where: "with them", another: "another provider" },
  office: { where: "there", another: "another office" },
} as const;

export function RetireDialog({
  what,
  name,
  retire,
  onClose,
  blockedLink,
  children,
}: Readonly<{
  what: keyof typeof BOOKED;
  name: string;
  retire: () => Promise<SettingsCommandOutcome>;
  onClose: () => void;
  /** Where the bookings in the way can be moved from. */
  blockedLink?: (conflicts: readonly SettingsConflict[]) => ReactNode;
  children: ReactNode;
}>) {
  const [blocked, setBlocked] = useState<readonly SettingsConflict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { where, another } = BOOKED[what];
  const them = blocked?.length === 1 ? "it" : "them";

  async function run() {
    setPending(true);
    setError(null);
    try {
      const outcome = await retire();
      if (outcome.ok) onClose();
      else if (outcome.code === "schedule_in_use" && outcome.conflicts !== undefined)
        setBlocked(outcome.conflicts);
      else setError(settingsFailureMessage(outcome.code));
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsSheet
      title={blocked === null ? `Retire ${name}?` : `${name} still has bookings`}
      testId={`retire-${what}-dialog`}
      busy={pending}
      onClose={onClose}
      onSubmit={() => {
        if (blocked === null) void run();
      }}
      footer={
        blocked === null ? (
          <>
            <DialogClose
              data-glass="secondary"
              data-initial-focus
              disabled={pending}
              render={<Button variant="outline" />}
            >
              Keep {name}
            </DialogClose>
            <PlainButton
              type="submit"
              disabled={pending}
              className="portal-confirm-dialog-destructive min-h-11 disabled:opacity-60"
            >
              {pending ? "Retiring…" : "Retire"}
            </PlainButton>
          </>
        ) : (
          <DialogClose key="done" autoFocus data-glass="primary" render={<Button />}>
            Done
          </DialogClose>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[0.875rem] leading-5 text-(--wgi-name-ink)">
          {blocked === null ? (
            children
          ) : (
            <>
              {appointmentCount(blocked.length)} {blocked.length === 1 ? "is" : "are"} still booked{" "}
              {where}. Move {them} to {another} or cancel {them}, then retire {name}.
            </>
          )}
        </p>
        {blocked === null ? (
          <SettingsError message={error} />
        ) : (
          <>
            <ConflictList conflicts={blocked} />
            {blockedLink?.(blocked)}
          </>
        )}
      </div>
    </SettingsSheet>
  );
}
