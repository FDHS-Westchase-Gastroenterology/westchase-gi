"use client";

import { Search } from "@/design/icons";
import { DialogTrigger } from "@/design/ui/dialog";
import { SidebarMenuButton } from "@/design/ui/sidebar";

import { usePortalCommands } from "./portal-commands";

/* The ways into Find patient a person can see: the field at the head of the
   column (its glass on the rail), and the glass in the phone's header. The
   keys are the shell's (portal-commands.tsx). */

/** The column's field. On the rail it is its glass, named by a tooltip. */
export function FinderField() {
  const { finder } = usePortalCommands();
  return (
    <SidebarMenuButton
      tooltip="Find patient"
      className="portal-sidebar-find"
      aria-keyshortcuts="/ Meta+K Control+K"
      render={<DialogTrigger controller={finder} />}
    >
      <Search />
      <span className="portal-rail-label">Find patient</span>
      <kbd aria-hidden="true">/</kbd>
    </SidebarMenuButton>
  );
}

/** The phone header's glass. */
export function FinderButton() {
  const { finder } = usePortalCommands();
  return (
    <DialogTrigger controller={finder} className="portal-mobile-find" aria-label="Find patient">
      <Search width={20} height={20} />
    </DialogTrigger>
  );
}
