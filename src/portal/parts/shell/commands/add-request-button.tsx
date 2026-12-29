"use client";

import { Plus } from "@/design/icons";
import { Button } from "@/design/ui/button";
import { DialogTrigger } from "@/design/ui/dialog";
import type { StaffRequestPrefill } from "@/portal/parts/add-request/add-appointment-dialog";

import { usePortalCommands } from "./portal-commands";

const EMPTY: StaffRequestPrefill = {};

/** Home's primary command: opens the shell's Add request dialog, empty. */
export function AddRequestButton() {
  const { addRequest } = usePortalCommands();
  return (
    <DialogTrigger
      controller={addRequest}
      payload={EMPTY}
      data-testid="home-add-patient-request"
      render={<Button className="portal-command" />}
    >
      <Plus data-icon="inline-start" />
      Add request
    </DialogTrigger>
  );
}
